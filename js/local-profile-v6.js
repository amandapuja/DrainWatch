// Browser-local profile only; does not authorize server APIs.
export const PROFILE_KEY='drainwatch.local-profile.v1', SESSION_KEY='drainwatch.profile-session.v1';
const encoder=new TextEncoder();
export const normalizeEmail=email=>String(email).trim().toLowerCase();
export async function passwordVerifier(password,salt,cryptoImpl=globalThis.crypto){
 const base=await cryptoImpl.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await cryptoImpl.subtle.deriveBits({name:'PBKDF2',salt:new Uint8Array(salt),iterations:600000,hash:'SHA-256'},base,256);
 return Array.from(new Uint8Array(bits),n=>n.toString(16).padStart(2,'0')).join('');
}
export function readProfile(storage){try{const data=JSON.parse(storage.getItem(PROFILE_KEY)||'null');return data&&typeof data.email==='string'&&Array.isArray(data.salt)&&data.salt.length===16&&/^[a-f0-9]{64}$/.test(data.verifier)?data:null;}catch{return null;}}
export async function createProfile(storage,email,password,cryptoImpl=globalThis.crypto){
 email=normalizeEmail(email);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||password.length<8||password.length>128)throw Error('Gunakan email valid dan kata sandi 8–128 karakter.');
 if(readProfile(storage))throw Error('Browser ini sudah memiliki profil. Silakan masuk.');
 const salt=Array.from(cryptoImpl.getRandomValues(new Uint8Array(16)));
 const verifier=await passwordVerifier(password,salt,cryptoImpl);
 storage.setItem(PROFILE_KEY,JSON.stringify({email,salt,verifier}));return email;
}
export async function authenticate(storage,email,password,cryptoImpl=globalThis.crypto){
 const profile=readProfile(storage);if(!profile||normalizeEmail(email)!==profile.email||password.length>128)throw Error('Email atau kata sandi tidak cocok untuk profil browser ini.');
 const actual=await passwordVerifier(password,profile.salt,cryptoImpl);let diff=0;for(let i=0;i<64;i++)diff|=actual.charCodeAt(i)^profile.verifier.charCodeAt(i);
 if(diff)throw Error('Email atau kata sandi tidak cocok untuk profil browser ini.');return profile.email;
}
export function readSession(storage,profileStorage){try{const email=storage.getItem(SESSION_KEY);return email&&readProfile(profileStorage)?.email===email?email:null;}catch{return null;}}
