import JSZip from 'jszip';
import type { Block, Book, Chapter } from '../types';
const textOf=(el:Element|null|undefined)=>el?.textContent?.trim()??'';
const byLocal=(root:Document|Element,name:string)=>Array.from(root.getElementsByTagNameNS('*',name));
const firstLocal=(root:Document|Element,name:string)=>byLocal(root,name)[0]??null;
const resolve=(base:string,path:string)=>new URL(path,`https://epub.invalid/${base}`).pathname.replace(/^\//,'');
function safeBlocks(doc:Document):Block[]{
  doc.querySelectorAll('script,style,iframe,object,embed,form,video,audio,svg,math').forEach(n=>n.remove());
  doc.querySelectorAll('*').forEach(el=>{[...el.attributes].forEach(a=>{if(/^on/i.test(a.name)||['src','href','xlink:href'].includes(a.name)&&/^\s*(javascript:|https?:|\/\/|data:)/i.test(a.value))el.removeAttribute(a.name);});});
  const out:Block[]=[]; const nodes=doc.body?.querySelectorAll('h1,h2,h3,h4,h5,h6,p,blockquote,li')??[];
  nodes.forEach(el=>{const text=(el.textContent??'').replace(/\s+/g,' ').trim();if(!text)return;const tag=el.tagName.toLowerCase();const type:Block['type']=tag.startsWith('h')?'heading':tag==='blockquote'?'quote':tag==='li'?'list':'paragraph';out.push({type,text,html:el.innerHTML.replace(/<\/?(?:script|style|iframe)[^>]*>/gi,'')});});
  if(!out.length){const text=(doc.body?.textContent??'').replace(/\s+/g,' ').trim();if(text)out.push({type:'paragraph',text});}
  return out;
}
export async function parseEpub(file:File):Promise<Book>{
  if(!file.name.toLowerCase().endsWith('.epub'))throw new Error('Choose an EPUB file.');
  const zip=await JSZip.loadAsync(file); const container=await zip.file('META-INF/container.xml')?.async('text');if(!container)throw new Error('This EPUB is missing its container metadata.');
  const cdoc=new DOMParser().parseFromString(container,'application/xml');const opfPath=firstLocal(cdoc,'rootfile')?.getAttribute('full-path')||'';
  if(!opfPath)throw new Error('Could not locate the EPUB package file.');
  const opfText=await zip.file(opfPath)?.async('text');if(!opfText)throw new Error('The EPUB package file could not be read.');
  const opf=new DOMParser().parseFromString(opfText,'application/xml');
  const encryption=await zip.file('META-INF/encryption.xml')?.async('text');if(encryption){const encDoc=new DOMParser().parseFromString(encryption,'application/xml');const algorithms=byLocal(encDoc,'EncryptionMethod').map(el=>el.getAttribute('Algorithm')||'');const hasContentEncryption=algorithms.some(a=>a&&!/(font|obfuscat|idpf\.org\/2008\/embedding|adobe\.com\/pdf\/.*font)/i.test(a));if(hasContentEncryption)throw new Error('This book appears to use DRM encryption. DRM-protected books are not supported.');}
  const metadata=firstLocal(opf,'metadata');const title=textOf(metadata?firstLocal(metadata,'title'):null)||file.name.replace(/\.epub$/i,'');const author=textOf(metadata?firstLocal(metadata,'creator'):null)||'Unknown author';const language=textOf(metadata?firstLocal(metadata,'language'):null)||'en';
  const base=opfPath.split('/').slice(0,-1).join('/');const manifest=new Map<string,{href:string;type:string;properties:string}>();
  byLocal(opf,'item').filter(el=>el.parentElement?.localName==='manifest').forEach(el=>manifest.set(el.getAttribute('id')||'',{href:resolve(base,el.getAttribute('href')||''),type:el.getAttribute('media-type')||'',properties:el.getAttribute('properties')||''}));
  const coverMeta=byLocal(opf,'meta').find(el=>el.getAttribute('name')==='cover');const coverId=coverMeta?.getAttribute('content')||[...manifest.entries()].find(([,v])=>v.properties.includes('cover-image'))?.[0];let cover:Blob|undefined;
  if(coverId){const item=manifest.get(coverId);if(item){const data=zip.file(item.href);if(data)cover=new Blob([await data.async('uint8array')],{type:item.type||'application/octet-stream'});}}
  const spineElement=firstLocal(opf,'spine');const spine=(spineElement?byLocal(spineElement,'itemref'):[]).map(el=>manifest.get(el.getAttribute('idref')||'')).filter((x):x is NonNullable<typeof x>=>!!x&&/xhtml|html/i.test(x.type));
  if(!spine.length)throw new Error('No readable chapters were found in this EPUB.');
  const chapters:Chapter[]=[];
  for(let i=0;i<spine.length;i++){const item=spine[i];const source=await zip.file(item.href)?.async('text');if(!source)continue;const doc=new DOMParser().parseFromString(source,'text/html');const blocks=safeBlocks(doc);if(!blocks.length)continue;const heading=blocks.find(b=>b.type==='heading')?.text;const chapterTitle=heading||`Chapter ${chapters.length+1}`;const wordCount=blocks.reduce((n,b)=>n+b.text.split(/\s+/).filter(Boolean).length,0);chapters.push({id:`chapter-${chapters.length}`,title:chapterTitle,index:chapters.length,blocks,wordCount,estimatedSeconds:Math.round(wordCount/2.4*60)});}
  if(!chapters.length)throw new Error('The EPUB contains no readable text.');
  return {id:crypto.randomUUID(),title,author,language,addedAt:Date.now(),lastOpenedAt:Date.now(),cover,file,chapters,progress:0};
}
