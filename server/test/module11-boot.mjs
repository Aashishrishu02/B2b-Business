import 'reflect-metadata';
import {NestFactory} from '@nestjs/core';
import {writeFile} from 'node:fs/promises';
process.env.QA_ISOLATED_MODE='true';process.env.DATABASE_URL='postgresql://module11qa@127.0.0.1:16444/b2b_module11_qa';process.env.DIRECT_URL=process.env.DATABASE_URL;process.env.REDIS_URL='redis://127.0.0.1:16445/15';process.env.JWT_ACCESS_SECRET='module11-isolated-access-secret-123456789';process.env.JWT_REFRESH_SECRET='module11-isolated-refresh-secret-123456789';process.env.FRONTEND_URL='http://127.0.0.1:5191';process.env.OBSERVE_APP_KEY='';process.env.OBSERVE_APP_SECRET='';process.env.GEMINI_API_KEY='';process.env.IMAGE_GENERATION_ENABLED='false';process.env.GOOGLE_CLIENT_ID='';process.env.GOOGLE_CLIENT_SECRET='';process.env.GOOGLE_LIVE_PUBLISH_ENABLED='false';
// Fail closed on external fetch during this startup check.
const nativeFetch=globalThis.fetch;globalThis.fetch=(input,...args)=>{const url=new URL(String(input?.url||input));if(!['127.0.0.1','localhost'].includes(url.hostname))throw Error('External fetch blocked in Module 11 QA');return nativeFetch(input,...args);};
const {AppModule}=await import('../dist/app.module.js');const app=await NestFactory.create(AppModule,{logger:['error','warn'],abortOnError:false});
try{await app.init();await writeFile('../documentation/module11/boot-check.json',JSON.stringify({fullApplicationModuleInitialized:true,externalProvidersDisabled:true,localPostgres:16444,localRedis:16445}));console.log('Full application module initialized with isolated local resources');}finally{await app.close();}
