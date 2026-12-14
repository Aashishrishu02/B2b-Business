// Real OAuth and guards, isolated database/Redis, no provider synchronization.
import 'reflect-metadata';
import 'dotenv/config';
import pg from 'pg';
Object.assign(process.env, {
 QA_ISOLATED_MODE:'true', NODE_ENV:'development', PORT:'5001',
 DATABASE_URL:'postgresql://module11qa@127.0.0.1:16444/b2b_review_verification_20261212',
 DIRECT_URL:'postgresql://module11qa@127.0.0.1:16444/b2b_review_verification_20261212',
 REDIS_URL:'redis://127.0.0.1:16446/13', FRONTEND_URL:'http://localhost:3001',
 CORS_ORIGINS:'http://localhost:3001', GOOGLE_LIVE_PUBLISH_ENABLED:'false', LIVE_GBP_PUBLISH_ENABLED:'false',
 IMAGE_GENERATION_ENABLED:'false', READ_CACHE_ENABLED:process.env.VERIFICATION_READ_CACHE==='true'?'true':'false', READ_CACHE_NAMESPACE:'b2b:verification:http:v2', READ_CACHE_TTL_SECONDS:process.env.VERIFICATION_CACHE_TTL||'15',
 OBSERVE_APP_KEY:'', OBSERVE_APP_SECRET:'',
});
const db=new pg.Client({connectionString:process.env.DATABASE_URL});await db.connect();
if((await db.query("select current_setting('data_directory') dir")).rows[0].dir!='/tmp/b2b-module11-qa-pg')throw Error('Isolation failed');
const reviews=Number((await db.query('select count(*) from "Review"')).rows[0].count);
if(reviews!==6)throw Error('Expected six persisted review records in snapshot');
await db.end();
const {GbpSyncQueueService,GbpSyncProcessor}=await import('../dist/google/gbp-sync.processor.js');
GbpSyncQueueService.prototype.onModuleInit=async function(){};
GbpSyncQueueService.prototype.enqueueSyncJob=async function(){throw Error('Google synchronization disabled in isolated verification');};
GbpSyncProcessor.prototype.process=async function(){throw Error('Google synchronization disabled in isolated verification');};
const {NestFactory}=await import('@nestjs/core');
const {AppModule}=await import('../dist/app.module.js');
const {configureApp}=await import('../dist/app-setup.js');
const app=await NestFactory.create(AppModule,{logger:['error','warn'],abortOnError:false});
// Verification browser may read and authenticate; all business mutations forbidden.
app.use((req,res,next)=>{
 if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!/^\/api\/v1\/platform\/auth\/(google\/exchange|refresh|logout)/.test(req.url))return res.status(403).json({message:'Business mutations disabled during isolated verification'});
 next();
});
configureApp(app);await app.listen(Number(process.env.VERIFICATION_PORT||5001),'127.0.0.1');
console.log('Isolated verification API ready on localhost:'+Number(process.env.VERIFICATION_PORT||5001)+'; synchronization disabled; read cache '+process.env.READ_CACHE_ENABLED);
