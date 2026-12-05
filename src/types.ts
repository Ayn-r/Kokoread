export type Theme = 'light'|'dark'|'sepia'|'oled';
export type Block = { type:'heading'|'paragraph'|'quote'|'list'; text:string; html?:string };
export type Chapter = { id:string; title:string; index:number; blocks:Block[]; wordCount:number; estimatedSeconds:number };
export type Book = { id:string; title:string; author:string; language:string; addedAt:number; lastOpenedAt:number; cover?:Blob; file:Blob; chapters:Chapter[]; progress:number };
export type ReadingProgress = { bookId:string; chapterIndex:number; sentenceIndex:number; wordIndex:number; percent:number; updatedAt:number };
export type AppSettings = { theme:Theme; fontSize:number; lineHeight:number; fontFamily:string; margin:number; voice:string; speed:number; backend:'local'|'server'; serverUrl:string; autoScroll:boolean };
export const DEFAULT_SETTINGS:AppSettings = {theme:'light',fontSize:20,lineHeight:1.8,fontFamily:'serif',margin:12,voice:'af_heart',speed:1,backend:'local',serverUrl:'',autoScroll:true};
export type Voice = { id:string; name:string; language:string; gender:string };
