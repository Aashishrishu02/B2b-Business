import {spawnSync} from 'node:child_process';
const exportSql=spawnSync('/opt/homebrew/opt/postgresql@18/bin/pg_restore',['--no-owner','--no-acl','--file=-','/tmp/b2b-review-verification.dump'],{encoding:'utf8',maxBuffer:64*1024*1024});
if(exportSql.status!==0)throw Error('SQL extraction failed');
const sql=exportSql.stdout.replace(/^SET transaction_timeout = 0;\n/m,'');
const restore=spawnSync('/opt/homebrew/opt/postgresql@18/bin/psql',['-X','--set=ON_ERROR_STOP=1','postgresql://module11qa@127.0.0.1:16444/b2b_review_verification_20261212'],{input:sql,encoding:'utf8',maxBuffer:64*1024*1024});
if(restore.status!==0)throw Error(restore.stderr);
console.log('Snapshot restored locally');
