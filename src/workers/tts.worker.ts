/// <reference lib="webworker" />
import { KokoroTTS } from 'kokoro-js';
let engine:Awaited<ReturnType<typeof KokoroTTS.from_pretrained>>|null=null;
self.onmessage=async(e:MessageEvent)=>{const {id,type,text,voice,speed,device,dtype}=e.data;
 try{
  if(type==='init'){
   if(!engine){engine=await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX',{dtype:dtype||'q8',device:device||'wasm',progress_callback:(p:any)=>self.postMessage({type:'progress',progress:p?.progress??0})} as any);}
   self.postMessage({id,type:'ready',voices:await engine.list_voices()});return;
  }
  if(type==='speak'){
   if(!engine)throw new Error('Voice engine is not loaded.');const audio=await engine.generate(text,{voice:voice||'af_heart',speed:Math.min(4,Math.max(.5,speed||1))});const data=audio.audio instanceof Float32Array?audio.audio:new Float32Array(audio.audio as any);const copy=data.slice();self.postMessage({id,type:'audio',audio:copy.buffer,sampleRate:audio.sampling_rate||24000},[copy.buffer]);return;
  }
 }catch(error){self.postMessage({id,type:'error',error:error instanceof Error?error.message:String(error)});}
};
export {};
