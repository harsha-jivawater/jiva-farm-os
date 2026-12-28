import {chromium} from 'playwright'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
import {randomUUID} from 'node:crypto'
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,base='http://127.0.0.1:3187'
if(url!=='http://127.0.0.1:54321'||process.env.GITHUB_ACTIONS!=='true')throw Error()
const admin=createClient(url,process.env.SERVICE_ROLE_KEY), browser=await chromium.launch()
const routes=['operations-control','operations-control','sales','farmer-leads','farmer-leads','pilots','pilots','pilots','marketing-library','marketing-library','dealers','devices','dispatches','dashboard']
for(const [table,size] of [['pilots',2000],['dealers',5000]]){
const {count}=await admin.from(table).select('id',{head:true,count:'exact'})
if(count!==size)throw Error(table+' size '+count)
}
const staff=[]
for(let i=0;i<30;i++){
const role=['Admin','Management','Sales Head','RSM','Salesperson','Agronomist','Research Assistant','R&D Head','Marketing Head','Designer','HR & Legal','Stock / Dispatch','Accounts','Viewer'][i%14]
const email=randomUUID()+'@jivawater.com',password=randomUUID()+'8A!'
const {data:{user},error}=await admin.auth.admin.createUser({email,password,email_confirm:true})
if(error)throw error
const result=await admin.from('users').insert({id:user.id,email,role,full_name:'Local exercise '+i,is_active:true,must_change_password:false})
if(result.error)throw result.error
const page=await browser.newPage()
let cookies=[]
const client=createServerClient(url,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{cookies:{getAll:()=>cookies,setAll:a=>cookies=a}})
const auth=await client.auth.signInWithPassword({email,password})
if(auth.error)throw auth.error
await page.context().addCookies(cookies.map(({name,value})=>({name,value,url:base})))
staff.push({page,role,i})
}
let failures=0
const start=Date.now()
await Promise.all(staff.map(async({page,role,i})=>{
let n=0
await new Promise(r=>setTimeout(r,i*900))
do{
const route=n++%3===1?'my-pending-work':routes[i%14],t=Date.now()
try{
const res=await page.goto(base+'/'+route,{timeout:45000,waitUntil:'domcontentloaded'})
await page.waitForTimeout(500)
const body=await page.locator('body').innerText({timeout:5000})
const result=[role,route,Date.now()-t,res.status(),new URL(page.url()).pathname,body.match(/unavailable|access denied|something went wrong|application error|could not be loaded|permission denied/i)?.[0]||'']
if(result[3]!==200||result[5]||!(result[4]==='/'+route||(route==='dashboard'&&result[4]==='/my-pending-work')))failures++
console.log(JSON.stringify(result))
}catch{failures++;console.log(JSON.stringify([role,route,Date.now()-t,0,'','failed']))}
await new Promise(r=>setTimeout(r,25000))
}while(Date.now()-start<3600000)
}))
await browser.close()
console.log({failures,seconds:(Date.now()-start)/1000})
if(failures)process.exitCode=1
