const {defineConfig}=require('@playwright/test');
module.exports=defineConfig({testDir:'./wtr-isolated',timeout:180000,workers:1,retries:0,forbidOnly:true,reporter:[['list'],['json',{outputFile:process.env.WTR_BROWSER_REPORT}]],use:{baseURL:'http://127.0.0.1:4200',browserName:'chromium',serviceWorkers:'block'}});
