import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const nodes=new Map();const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',disabled:false,classList:{toggle(){}},setAttribute(){}});return nodes.get(id);};
let responseError=null;let thrown=null;let redirects=0;
const context=vm.createContext({document:{addEventListener(){},getElementById:node,querySelector:()=>node('submit')},
 window:{location:{pathname:'/login.html'},crypto:{randomUUID:()=> '85b0de80-1234'},setTimeout,clearTimeout,addEventListener(){}},console:{error(){}},
 db:{auth:{signInWithPassword:async()=>{if(thrown)throw thrown;return {data:responseError?null:{user:{id:'member'}},error:responseError};}}}});
vm.runInContext(fs.readFileSync('js/auth/auth.js','utf8'),context);
vm.runInContext('resolveLoginEmail=async value=>value;redirectByProfile=async()=>{window.redirected=true;};',context);
node('login-identifier').value='coach@example.test';node('login-password').value='test-only';
const login=()=>context.handleLogin({preventDefault(){}});
for(const error of [
 {code:'invalid_credentials',status:400,message:'Invalid login credentials'},
 {status:400,message:'Invalid email or password'},
 {error_code:'invalid_login_credentials',message:'Unauthorized'},
 {status:400,error_description:'Invalid login credentials'}
]){
 responseError=error;await login();
 assert.equal(node('login-message').textContent,'The email, username, or password is incorrect.');
 assert.equal(node('submit').disabled,false,'failed login remains retryable');
 assert.equal(context.window.redirected,undefined);
}
responseError=null;
for(const error of [new TypeError('Load failed'),new TypeError('Failed to fetch'),{name:'AuthRetryableFetchError',message:'Network request failed',status:0}]){
 thrown=error;await login();
 assert.match(node('login-message').textContent,/Could not connect/);
 assert.doesNotMatch(node('login-message').textContent,/Reference|password is incorrect/,'network failures do not claim the password was checked');
 assert.equal(context.window.__ripCityLastAuthAttempt.stage,'password-login','diagnostics are retained internally');
}
thrown=null;responseError={message:'Unexpected auth failure',status:500};await login();assert.match(node('login-message').textContent,/Reference 85B0DE80 \(password-login\)/,'unexpected errors keep their support reference');
responseError=null;await login();assert.equal(context.window.redirected,true,'a successful retry still redirects');
assert.equal(node('login-password').value,'test-only','errors do not erase the entered password');
console.log('Incorrect credentials, Safari/network failures, support references, retry controls and successful login passed');
