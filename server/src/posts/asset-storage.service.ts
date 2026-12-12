import { Injectable, BadRequestException } from '@nestjs/common';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export abstract class AssetStorage {abstract put(key:string,data:Buffer):Promise<void>;abstract get(key:string):Promise<Buffer>;}
@Injectable()
export class LocalAssetStorage extends AssetStorage {
 private root=join(process.cwd(),'uploads','studio');
 async put(key:string,data:Buffer){await mkdir(this.root,{recursive:true});await writeFile(join(this.root,key),data);}
 async get(key:string){if(!/^[a-f0-9-]+$/.test(key))throw new BadRequestException();return readFile(join(this.root,key));}
}
