import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
// Runs the migrations on an in-memory Postgres with stand-ins for Supabase's auth and storage, then tries to break the rules.

const OWN='11111111-1111-1111-1111-111111111111',MGR='22222222-2222-2222-2222-222222222222',MGR2='44444444-4444-4444-4444-444444444444',NOBODY='33333333-3333-3333-3333-333333333333';
let pass=0,fail=0;
const db=new PGlite();
async function as(uid){await db.exec('reset role');if(uid){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated');}else{await db.query("select set_config('request.jwt.claim.sub','',false)");await db.exec('set role anon');}}
async function ok(name,fn){try{await fn();pass++;console.log('  ok  ',name)}catch(e){fail++;console.log('  FAIL',name,'-',e.message)}}
async function rejects(name,sql,params,re){await ok(name,async()=>{let err=null;try{await db.query(sql,params||[])}catch(e){err=e}if(!err)throw new Error('expected an error');if(re&&!re.test(err.message))throw new Error('wrong error: '+err.message)})}
async function zero(name,sql,params){await ok(name,async()=>{const r=await db.query(sql,params||[]);if((r.affectedRows??r.rows.length)!==0)throw new Error('expected 0 rows, got '+(r.affectedRows??r.rows.length))})}
(async()=>{
await db.exec(`
create role anon nologin; create role authenticated nologin;
grant usage on schema public to anon, authenticated;
create schema auth; create schema storage;
grant usage on schema auth, storage to anon, authenticated;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects(id uuid default gen_random_uuid() primary key, bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
grant select, insert on storage.objects to authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
grant execute on function storage.foldername(text) to authenticated;
`);
for (const f of ['0001_profiles.sql', '0002_payroll.sql', '0001_profiles.sql']) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
await db.exec(`insert into auth.users(id,email) values ('${OWN}','owner@x.co'),('${MGR}','mgr@x.co'),('${MGR2}','mgr2@x.co'),('${NOBODY}','none@x.co');`);
await db.exec(`delete from public.profiles where id='${NOBODY}'; update public.profiles set role='Owner' where id='${OWN}';`);
console.log('profiles:',(await db.query('select email,role from public.profiles order by email')).rows.map(r=>r.email+':'+r.role).join(' '));

console.log('\nprofiles');
await as(MGR);
await zero('manager cannot promote self',`update public.profiles set role='Owner' where id='${MGR}'`);
await as(NOBODY);
await ok('user without profile sees no profiles',async()=>{if((await db.query('select * from public.profiles')).rows.length)throw new Error('saw rows')});


// The SQL tax calculation must give the same answers as src/tax.ts.
const { computePay } = await import(path.join(dir,'..','..','src','tax.ts'));
const q=async(sql,p)=>(await db.query(sql,p)).rows;
let emps={},run;
console.log('\npayroll');
await as(MGR);
await rejects('pension above 27.5% rejected',"insert into public.pay_employees(name,department,base,pension_pct) values ('x','y',100,30)",[],/check/);
const cases=[[30000,0,0,0,0],[9000,500,0,0,0],[17712,0,0,7.5,0],[50000,3000,5000,15,800],[120000,10000,0,27.5,0],[400000,0,50000,10,0],[1500000,0,0,5,0],[2200000,0,0,0,0],[2000,0,0,0,0]];
for(const [i,c] of cases.entries()) await ok('employee '+i,async()=>{emps[i]=(await q("insert into public.pay_employees(name,department,base,allowance,pension_pct,other_deduction) values ($1,'Ops',$2,$3,$4,$5) returning id",['E'+i,c[0],c[1],c[3],c[4]]))[0].id});
await ok('manager prepares a run',async()=>{run=(await q("insert into public.pay_runs(period,status,prepared_by,approved_by,paid_on) values ('2026-03','Paid',$1,$1,'2026-03-31') returning *",[OWN]))[0];if(run.status!=='Draft'||run.prepared_by!==MGR||run.approved_by||run.paid_on)throw new Error(JSON.stringify(run))});
await rejects('one run per month',"insert into public.pay_runs(period) values ('2026-03')",[],/unique|duplicate/);
for(const [i,c] of cases.entries()) await ok('SQL pay matches tax.ts for base '+c[0],async()=>{
 // c = [base, allowance, bonus, pension%, other]
 const l=(await q("insert into public.pay_lines(run_id,employee_id,bonus,extra_deduction,net,paye) values ($1,$2,$3,0,999999,0) returning *",[run.id,emps[i],c[2]]))[0];
 const e=computePay({base:c[0],allowance:c[1],bonus:c[2],pensionPct:c[3],otherDeduction:c[4],extraDeduction:0});
 const map={gross:e.gross,pension:e.pension,paye:e.paye,uif_employee:e.uifEmployee,uif_employer:e.uifEmployer,sdl:e.sdl,net:e.net,employer_cost:e.employerCost};
 for(const k in map) if(Math.abs(Number(l[k])-map[k])>0.0001) throw new Error(k+': sql '+l[k]+' vs ts '+map[k]);
});
await ok('R30,000 gives PAYE 4783.08 and UIF 177.12',async()=>{const l=(await q("select paye,uif_employee from public.pay_lines where employee_id=$1",[emps[0]]))[0];if(Number(l.paye)!==4783.08||Number(l.uif_employee)!==177.12)throw new Error(JSON.stringify(l))});
await ok('bonus and one-off deduction recalculate',async()=>{const l=(await q("update public.pay_lines set bonus=5000, extra_deduction=100, net=1 where employee_id=$1 returning gross,net",[emps[0]]))[0];if(Number(l.gross)!==35000||Number(l.net)<=1)throw new Error(JSON.stringify(l))});
await rejects('deductions above pay are rejected',`update public.pay_lines set extra_deduction=99999 where employee_id='${emps[8]}'`,[],/more than the pay/);
await ok('line can be removed from a draft',async()=>{await db.query("delete from public.pay_lines where employee_id=$1",[emps[8]])});
await rejects('preparer cannot approve (and manager cannot)',`update public.pay_runs set status='Approved' where id='${run.id}'`,[],/Only the Owner/);
await as(OWN);
await ok('owner can approve a run someone else prepared',async()=>{const r=(await q(`update public.pay_runs set status='Approved' where id='${run.id}' returning *`))[0];if(r.approved_by!==OWN)throw new Error('approver')});
await rejects('approved run lines are frozen',`update public.pay_lines set bonus=1 where employee_id='${emps[0]}'`,[],/draft pay run/);
await rejects('approved run lines cannot be removed',`delete from public.pay_lines where employee_id='${emps[0]}'`,[],/draft pay run/);
await ok('approved run cannot be deleted (0 rows)',async()=>{const r=await db.query("delete from public.pay_runs where id=$1",[run.id]);if(r.affectedRows!==0)throw new Error('deleted')});
await ok('mark paid sets the date and cannot be undone',async()=>{const r=(await q(`update public.pay_runs set status='Paid', paid_on='2000-01-01' where id='${run.id}' returning paid_on`))[0];if(String(r.paid_on).startsWith('2000'))throw new Error('date spoofed')});
await rejects('paid run cannot go back',`update public.pay_runs set status='Draft' where id='${run.id}'`,[],/Approve the pay run/);
await as(OWN);
await ok('owner cannot approve own run',async()=>{const r2=(await q("insert into public.pay_runs(period) values ('2026-04') returning id"))[0].id;await db.query("insert into public.pay_lines(run_id,employee_id) values ($1,$2)",[r2,emps[0]]);let err=null;try{await db.query("update public.pay_runs set status='Approved' where id=$1",[r2])}catch(e){err=e}if(!err||!/prepared this run/.test(err.message))throw new Error('expected self-approval block: '+(err&&err.message))});
await ok('cannot approve an empty run',async()=>{await as(MGR);const r5=(await q("insert into public.pay_runs(period) values ('2026-05') returning id"))[0].id;await as(OWN);let err=null;try{await db.query("update public.pay_runs set status='Approved' where id=$1",[r5])}catch(e){err=e}if(!err||!/no payslips/.test(err.message))throw new Error('expected empty-run block: '+(err&&err.message))});
await as(MGR);
await ok('draft run can be deleted by staff',async()=>{const r3=(await q("insert into public.pay_runs(period) values ('2026-06') returning id"))[0].id;const r=await db.query("delete from public.pay_runs where id=$1",[r3]);if(r.affectedRows!==1)throw new Error('not deleted')});
await as(NOBODY);
await ok('non-staff sees no pay data',async()=>{for(const t of['pay_employees','pay_runs','pay_lines'])if((await q('select * from public.'+t)).length)throw new Error('saw '+t)});
await as(null);
await rejects('anonymous cannot read employees','select * from public.pay_employees',[],/permission denied/);
console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
})();
