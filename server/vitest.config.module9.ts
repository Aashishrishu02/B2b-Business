import {defineConfig} from 'vitest/config';
export default defineConfig({resolve:{tsconfigPaths:true},test:{include:['test/module9-*.integration.ts'],fileParallelism:false}});
