import {createClient} from '@supabase/supabase-js'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
const url=process.env.API_URL
assert.equal(url,'http://127.0.0.1:54321')
assert.equal(process.env.GITHUB_ACTIONS,'true')
const admin=createClient(url,process.env.SERVICE_ROLE_KEY)
async function ok(query){
 const caller=new Error()
 const {error,data}=await query
 if(error){console.error(caller.stack);throw error}
 return data
}
async function login(role){
 const email=randomUUID()+'@jivawater.com',password=randomUUID()+'8A!'
 const {user}=await ok(admin.auth.admin.createUser({email,password,email_confirm:true}))
 await ok(admin.from('users').insert({id:user.id,email,role,full_name:'QA '+role,is_active:true,must_change_password:false}))
 const client=createClient(url,process.env.ANON_KEY)
 await ok(client.auth.signInWithPassword({email,password}))
 return {client,id:user.id}
}
const staff=await Promise.all(['Research Assistant','Research Assistant','Admin','Admin'].map(login))
const visits=[]
for(const [i,person] of staff.slice(0,2).entries()){
 const pilot=await ok(admin.from('pilots').select('id').order('id').range(i,i).single())
 await ok(admin.from('pilots').update({research_assistant_user_id:person.id}).eq('id',pilot.id))
 const v=await ok(admin.from('planned_pilot_visits').update({assigned_user_id:person.id}).eq('pilot_id',pilot.id).select('id,pilot_id'))
 assert.equal(v.length,3)
 visits.push(...v.map(row=>({...row,...person,visit:row.id})))
}
async function upload(v,i){
 const id=randomUUID(), path='visit-reports/'+id+'/report_link/qa.pdf'
 await ok(v.client.storage.from('app-uploads').upload(path,Buffer.from('%PDF-1.4\nQA '+i+'\n%%EOF'),{contentType:'application/pdf'}))
 return {id,pilot_id:v.pilot_id,planned_pilot_visit_id:v.visit,report_date:new Date().toISOString().slice(0,10),
 report_type:'Pilot Monitoring Visit Report',report_status:'Submitted',submitted_by_user_id:v.id,report_title:'QA',report_summary:'QA '+i,
 issue_observed:false,approved_for_partner_sharing:false,report_link:'storage://app-uploads/'+path,parameter_observations:{}}
}
console.log('Assignments ready')
const payloads=await Promise.all(visits.map(upload))
const save=(i,p=payloads[i])=>ok(visits[i].client.rpc('save_pilot_visit_report',{p_report:p,p_new_visit_type:'Monitoring Visit'}))
const competing={...payloads[0],id:randomUUID(),report_summary:'competing'}
const devices=await ok(admin.from('devices').insert([1,2,3,4].map(i=>({serial_number:'QA10200'+i,product_model:'Vipasa',stock_entered_by_user_id:staff[2].id,created_by_user_id:staff[2].id}))).select('id,serial_number'))
const farmer=await ok(admin.from('farmer_leads').select('id').limit(1).single())
const dealers=await ok(admin.from('dealers').select('id').limit(2))
async function dispatch(n){
 const d=devices[n%4],who=staff[2+(n>=4?1:n%2)],dealer=n%4>=2
 return who.client.from('dispatches').insert({device_id:d.id,serial_number_snapshot:d.serial_number,product_model:'Vipasa',created_by_user_id:who.id,
 dispatch_type:dealer?'Dealer Stock Dispatch':'Farmer Sale Dispatch',destination_type:dealer?'Dealer':'Farmer',destination_name_snapshot:'QA',
 destination_farmer_lead_id:dealer?null:farmer.id,destination_dealer_id:dealer?dealers[n%2].id:null}).select('id').single()
}
console.log('Uploads ready')
const [reports,orders]=await Promise.all([
 Promise.all([...visits.map((_,i)=>save(i)),save(0,competing),save(1)]),
 Promise.all([0,1,2,3,4,6].map(dispatch))])
assert.equal(reports[0].id,reports[6].id)
assert.equal(reports[1].id,reports[7].id)
assert.equal((await save(2)).id,reports[2].id)
for(const [i,v] of visits.entries()){
 const row=await ok(admin.from('visit_reports').select('id,report_link,pilot_visit_id,report_summary').eq('planned_pilot_visit_id',v.visit).single())
 assert.equal(row.id,reports[i].id)
 assert.equal(row.report_link,payloads[i].report_link)
 assert.equal(row.report_summary,row.id===competing.id?'competing':'QA '+i)
 const actual=await ok(admin.from('pilot_visits').select('visit_report_id').eq('id',row.pilot_visit_id).single())
 assert.equal(actual.visit_report_id,row.id)
}
console.log('Verified six linked reports and concurrent retries')
for(const {error} of orders)if(error)assert.match(error.message,/uq_dispatches_active_device/)
assert.equal(orders.filter(x=>!x.error).length,4)
const rows=await ok(admin.from('dispatches').select('device_id').in('device_id',devices.map(x=>x.id)))
assert.equal(rows.length,4)
assert.equal(new Set(rows.map(x=>x.device_id)).size,4)
console.log('Verified four unique dispatches and two rejected collisions')
