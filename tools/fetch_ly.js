// Fetch a law's「法條沿革」page (every article: each version's text + 立法／修正理由)
// from 立法院法律系統. The site is session based, so a headless browser drives its search form.
//
// Usage: node tools/fetch_ly.js <立法院法律系統上的法規名稱> <out.html>
//   民法 is split into five laws there: 民法第一編總則 民法第二編債 民法第三編物權 民法第四編親屬 民法第五編繼承
// Requires Playwright (npm i playwright). Behind a proxy, HTTPS_PROXY is used.
const { chromium } = require('playwright');
const fs = require('fs');
const [name, out] = process.argv.slice(2);
if (!name || !out) { console.error('usage: node tools/fetch_ly.js <法規名稱> <out.html>'); process.exit(2); }
(async () => {
  const b = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {});
  const p = await b.newPage();
  p.setDefaultTimeout(180000);
  await p.goto('https://lis.ly.gov.tw/lglawc/lglawkm');
  await p.fill('input[name=_1_6_T]', name);
  await Promise.all([p.waitForNavigation(), p.click('input[name="_IMG_檢索"]')]);
  const law = await p.$$eval('a[href^="/lglawc/lawsingle"]', (as, n) => (as.find((a) => a.innerText.trim() === n) || {}).href, name);
  if (!law) { console.error('找不到法規：' + name); process.exit(1); }
  await p.goto(law); // current version
  const hist = await p.$$eval('a', (as) => (as.find((a) => a.innerText.replace(/\s+/g, '') === '法條沿革') || {}).href);
  await p.goto(hist, { waitUntil: 'domcontentloaded' });
  fs.writeFileSync(out, await p.content());
  console.log(name, '→', out);
  await b.close();
})();
