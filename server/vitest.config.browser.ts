import {defineConfig} from 'vitest/config';
export default defineConfig({resolve:{tsconfigPaths:true},test:{include:['test/module7-browser.qa.ts'],fileParallelism:false}});
