import {defineConfig} from 'vitest/config';
export default defineConfig({resolve:{tsconfigPaths:true},test:{include:['test/module8-*.integration.ts'],fileParallelism:false}});
