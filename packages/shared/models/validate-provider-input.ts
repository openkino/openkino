import { falInputSchemas } from './fal-input-schemas';

export type Schema={type?:string;enum?:unknown[];const?:unknown;properties?:Record<string,Schema>;required?:string[];items?:Schema;anyOf?:Schema[];oneOf?:Schema[];allOf?:Schema[];minimum?:number;maximum?:number;exclusiveMinimum?:number;exclusiveMaximum?:number;minLength?:number;maxLength?:number;minItems?:number;maxItems?:number;multipleOf?:number};
/** Validate the published request contract before reserving funds. Paths only:
 * never echo private prompts, references or credentials in errors. */
export function validSchema(s:Schema,v:unknown,path:string):string|undefined {
  if(s.anyOf&&!s.anyOf.some(branch=>!validSchema(branch,v,path)))return path;
  if(s.oneOf&&s.oneOf.filter(branch=>!validSchema(branch,v,path)).length!==1)return path;
  if(s.allOf){for(const branch of s.allOf){const error=validSchema(branch,v,path);if(error)return error;}}
  if(s.enum&&!s.enum.includes(v)||s.const!==undefined&&s.const!==v)return path;
  if(s.type==='null')return v===null?undefined:path;
  if(s.type==='boolean'&&typeof v!=='boolean')return path;
  if(s.type==='number'||s.type==='integer'){
    if(typeof v!=='number'||!Number.isFinite(v)||s.type==='integer'&&!Number.isSafeInteger(v))return path;
    if(v<(s.minimum??-Infinity)||v>(s.maximum??Infinity)||v<=(s.exclusiveMinimum??-Infinity)||v>=(s.exclusiveMaximum??Infinity)||s.multipleOf!==undefined&&v%s.multipleOf!==0)return path;
  }
  if(s.type==='string'&&(typeof v!=='string'||v.length<(s.minLength??0)||v.length>(s.maxLength??Infinity)))return path;
  if(s.type==='array'){
    if(!Array.isArray(v)||v.length<(s.minItems??0)||v.length>(s.maxItems??Infinity))return path;
    for(let i=0;i<v.length;i++){const error=s.items&&validSchema(s.items,v[i],path+'.'+i);if(error)return error;}
  }
  if(s.type==='object'||s.properties){
    if(!v||typeof v!=='object'||Array.isArray(v))return path;
    const obj=v as Record<string,unknown>;
    for(const key of s.required??[])if(obj[key]===undefined)return path+'.'+key;
    for(const [key,value] of Object.entries(obj)){
      const child=s.properties?.[key];
      if(!child)return path+'.'+key;
      const error=validSchema(child,value,path+'.'+key);if(error)return error;
    }
  }
}
export const museRatios=['1:1','16:9','9:16','4:3','3:4','3:2','2:3'];
/** fal endpoints only; hosted supplier contracts live on the site. */
export function validateProviderInput(endpoint:string,input:Record<string,unknown>){
  const schema=falInputSchemas[endpoint] as Schema|undefined;
  if(!schema)throw Error('unsupported_provider_endpoint');
  const error=validSchema(schema,input,'parameters');
  if(error)throw Error('invalid_provider_parameter:'+error);
}
