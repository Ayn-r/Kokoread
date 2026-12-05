import type { Voice } from '../types';
type Pending={resolve:(v:any)=>void;reject:(e:Error)=>void};
class TTSClient{
 worker:Worker|null=null; pending=new Map<number,Pending>(); seq=0; onProgress?:(n:number)=>void;
 private start(){if(!this.worker){this.worker=new Worker(new URL('../workers/tts.worker.ts',import.meta.url),{type:'module'});this.worker.onmessage=(e)=>{const m=e.data;if(m.type==='progress'){this.onProgress?.(m.progress);return;}const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);m.type==='error'?p.reject(new Error(m.error)):p.resolve(m);};}}
 private request(data:any){this.start();const id=++this.seq;return new Promise<any>((resolve,reject)=>{this.pending.set(id,{resolve,reject});this.worker!.postMessage({...data,id});});}
 async init(onProgress?:(n:number)=>void):Promise<Voice[]>{this.onProgress=onProgress;const device='gpu'in navigator?'webgpu':'wasm';const dtype=device==='webgpu'?'fp16':'q8';const result=await this.request({type:'init',device,dtype});return (result.voices||[]).map((v:any)=>typeof v==='string'?{id:v,name:v,language:v.startsWith('b')?'British English':'American English',gender:v.includes('f_')?'Female':'Male'}:{id:v.name||v.id,name:v.name||v.id,language:v.language||'English',gender:v.gender||'Voice'});}
 async speak(text:string,voice:string,speed:number):Promise<{audio:Float32Array;sampleRate:number}>{const r=await this.request({type:'speak',text,voice,speed});return {audio:new Float32Array(r.audio),sampleRate:r.sampleRate};}
 dispose(){this.worker?.terminate();this.worker=null;this.pending.clear();}
}
export const tts=new TTSClient();
