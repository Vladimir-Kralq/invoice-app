// Read-only media contract + visual QA. Every ERP URL is a loopback fixture.
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import sharp from 'sharp';
import { chromium } from '@playwright/test';

await mkdir('tmp/pdfs', { recursive: true });
const source = await PDFDocument.create(); source.registerFontkit(fontkit);
const font = await source.embedFont(await readFile('src/assets/NotoSans-Regular.ttf'), { subset: true });
for (let i = 0; i < 2; i++) {
  const page = source.addPage([595.28, 841.89]);
  page.drawRectangle({ x: 30, y: 750, width: 535, height: 55, color: rgb(.78,.1,.15) });
  page.drawText('NOTA / TEST FIXTURE', { x: 46, y: 770, font, size: 22, color: rgb(1,1,1) });
  for (const [index, line] of ['Фактура MEDIA-1', 'Доставчик: Примерна фирма / тестов адрес', 'Клиент: Тестов клиент', 'Дата: 17.11.2026   Падеж: 30.11.2026', 'Артикул: Тестов продукт', 'Количество: 2   Единична цена: 50,00 EUR', 'Данъчна основа: 100,00 EUR', 'ДДС: 20,00 EUR', 'Крайна сума: 120,00 EUR', `Страница ${i+1}`].entries()) page.drawText(line, { x: 40, y: 700-index*32, font, size: 13 });
}
const nativePdf = Buffer.from(await source.save());
const png = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#c71927' } }).png().toBuffer();
let pdfMode = 'ok'; let renderedPdf; let imageMode = 'ok'; const requests = [];
const invoice = id => ({ ...(id === 'MEDIA-1' && { custom_nota_payment_method: 'Wire Transfer', custom_nota_bank_account: 'PARTIAL-ACCOUNT', custom_nota_bank_name: 'Fixture bank' }), name: id, doctype: 'Sales Invoice', company: 'Тестова фирма', customer: 'CUSTOMER', customer_name: 'Тестов клиент', address_display: 'София, тестов адрес', posting_date: '2026-11-17', due_date: '2026-11-30', currency: 'EUR', party_account_currency: 'EUR', docstatus: id === 'FINAL' ? 1 : 0, status: id === 'FINAL' ? 'Unpaid' : 'Draft', net_total: 100, total_taxes_and_charges: 20, grand_total: 120, outstanding_amount: 120, taxes: [{ description: 'ДДС', rate: 20, tax_amount: 20, charge_type: 'On Net Total' }], items: (id === 'IMAGES' ? ['ITEM','NOIMAGE','EXTERNAL','REDIRECT','SVG','BAD'] : ['ITEM','NOIMAGE']).map((item_code,i) => ({ item_code, item_name: i ? 'Артикул без снимка' : 'Тестов продукт', qty: 1, rate: 50, amount: 50, uom: 'бр.' })) });
const fixture = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture'); const path = decodeURIComponent(url.pathname);
  if (path === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  if (path === '/pdfjs/pdf.mjs' || path === '/pdfjs/pdf.worker.mjs') { res.setHeader('Content-Type','text/javascript'); res.end(await readFile('node_modules/pdfjs-dist/build/'+path.split('/').pop())); return; }
  if (path === '/test.pdf') { res.setHeader('Content-Type','application/pdf'); res.end(renderedPdf); return; }
  if (path === '/render') { res.setHeader('Content-Type','text/html'); res.end(`<html><body style="margin:0;background:#ddd"><canvas id="page"></canvas><script type="module">import { getDocument,GlobalWorkerOptions } from '/pdfjs/pdf.mjs';GlobalWorkerOptions.workerSrc='/pdfjs/pdf.worker.mjs';const pdf=await getDocument({url:'/test.pdf'}).promise;window.texts=[];for(let i=1;i<=pdf.numPages;i++){const p=await pdf.getPage(i);window.texts.push((await p.getTextContent()).items.map(x=>x.str).join(' '));if(i===1){const viewport=p.getViewport({scale:1.2});const c=document.querySelector('canvas');c.width=viewport.width;c.height=viewport.height;await p.render({canvasContext:c.getContext('2d'),viewport}).promise;}}window.ready=true;</script></body></html>`); return; }
  requests.push({ path, method:req.method, cookie:req.headers.cookie, authorization:req.headers.authorization });
  const send = (data,status=200) => {res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if (path === '/api/method/login') { await req.resume(); res.setHeader('Set-Cookie','sid=media-employee; HttpOnly; Path=/'); return send({message:'Logged In'}); }
  assert.equal(req.method,'GET','no ERP mutation may be issued');
  if (req.headers.cookie !== 'sid=media-employee') return send({},401);
  if (path === '/api/method/frappe.auth.get_logged_user') return send({message:'employee@example.test'});
  if (path.startsWith('/api/resource/Sales Invoice/')) { const id=path.split('/').pop(); return send({data:invoice(id)},id==='DENIED'?403:id==='MISSING'?404:200); }
  if (path === '/api/method/frappe.utils.print_format.download_pdf') {
    assert.equal(url.searchParams.get('doctype'),'Sales Invoice'); assert.equal(url.searchParams.get('no_letterhead'),'0');assert.equal(url.searchParams.get('language'),'bg'); assert.equal(url.searchParams.has('doc'),false); assert.equal(url.searchParams.has('format'),false);
    if (pdfMode === 'forbidden') return send({exception:'SECRET'},403);
    if (pdfMode === 'down') return send({exception:'SECRET'},500);
    res.setHeader('Content-Type','application/pdf'); res.end(pdfMode==='invalid'?'not-a-pdf':nativePdf); return;
  }
  if (path === '/api/method/frappe.www.printview.get_html_and_style') {
    assert.equal(url.searchParams.get('doc'),'Sales Invoice'); assert.equal(url.searchParams.has('settings'),false);
    if (pdfMode === 'forbidden') return send({},403);
    return send({message:{html:'<div class="letter-head"><img src="/files/logo.png"><h2>Тестова фирма</h2></div><script>SECRET_TOKEN</script><style>body{background:url(http://untrusted.invalid)}</style><iframe src="http://untrusted.invalid"></iframe><p onclick="alert(1)">Тестов клиент</p><a href="http://192.0.2.10/app">Вътрешен линк</a><table><thead><tr><th>Артикул</th><th>Сума</th></tr></thead><tbody><tr><td>Тестов продукт</td><td>100,00 EUR</td></tr></tbody></table><p>ДДС 20,00 EUR</p><strong>Крайна сума 120,00 EUR</strong>',style:'@import url(http://untrusted.invalid)'}});
  }
  if (path.startsWith('/api/resource/Item/')) { const item=path.split('/').pop(); return send({data:{image: ({ ITEM:'/private/files/product.png',NOIMAGE:'',EXTERNAL:'http://untrusted.invalid/product.png',REDIRECT:'/files/redirect.png',SVG:'/files/unsafe.svg',BAD:'/files/bad.png' })[item]}}); }
  if (path === '/files/redirect.png') { res.writeHead(302,{Location:'/must-never-be-followed'});res.end();return; }
  if (path === '/files/unsafe.svg') {res.writeHead(200,{'Content-Type':'image/svg+xml'});res.end('<svg onload="alert(1)"/>');return;}
  if (path === '/files/bad.png') {res.writeHead(200,{'Content-Type':'image/png'});res.end('not-an-image');return;}
  if (path === '/files/logo.png' || path === '/private/files/product.png') {if(imageMode==='denied')return send({},403);res.writeHead(200,{'Content-Type':'image/png'});res.end(png);return;}
  return send({},404);
});
const production = process.argv.includes('--production');
fixture.listen(0,'127.0.0.1');await once(fixture,'listening');const erp=`http://127.0.0.1:${fixture.address().port}`;
await writeFile('.security-tsconfig.json',JSON.stringify({extends:'./tsconfig.json',include:['next-env.d.ts','src/**/*.ts','src/**/*.tsx','.next-security-test/types/**/*.ts','.next-security-test/dev/types/**/*.ts'],exclude:['node_modules']},null,2));
const root='http://localhost:3016';const next=spawn(process.execPath,['node_modules/next/dist/bin/next',production ? 'start' : 'dev', '--port','3016'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:production?'production':'development',NOTA_TEST_DIST:'.next-security-test',ERPNEXT_BASE_URL:erp,NOTA_ENABLE_DRAFT_CREATION:'false'}});
let logs='';next.stdout.on('data',b=>logs+=b);next.stderr.on('data',b=>logs+=b);let browser;
try {
  for(let i=0;i<100;i++){try{if((await fetch(root+'/login')).ok)break;}catch{}await new Promise(r=>setTimeout(r,250));}
  const path='/api/invoices/MEDIA-1';
  for(const suffix of ['/pdf','/print','/items/ITEM/image']) assert.equal((await fetch(root+path+suffix)).status,401);
  let res=await fetch(root+'/api/auth/login',{method:'POST',headers:{Origin:root,'Content-Type':'application/json'},body:JSON.stringify({user:'employee@example.test',password:'fixture-only'})});assert.equal(res.status,200);const cookie=res.headers.get('set-cookie').split(';')[0];const options={headers:{Cookie:cookie}};
  for(const kind of ['pdf','print','items/ITEM/image']) {const before=requests.length;assert.equal((await fetch(root+'/api/invoices/DENIED/'+kind,options)).status,403);assert.ok(requests.slice(before).every(r=>!r.path.includes('download_pdf')&&!r.path.includes('get_html_and_style')&&!r.path.includes('/files/')));}
  res=await fetch(root+path+'/pdf?download=1',options);assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);assert.match(res.headers.get('content-disposition'),/attachment; filename="DRAFT-MEDIA-1.pdf"/);assert.equal(res.headers.get('set-cookie'),null);
  renderedPdf=Buffer.from(await res.arrayBuffer());await writeFile('tmp/pdfs/draft-media.pdf',renderedPdf);const parsed=await PDFDocument.load(renderedPdf);assert.equal(parsed.getPageCount(),2);for(const page of parsed.getPages()){assert.ok(Math.abs(page.getWidth()-595.28)<.1);assert.ok(Math.abs(page.getHeight()-841.89)<.1);}assert.match(parsed.getTitle(),/ЧЕРНОВА/);
  res=await fetch(root+path+'/items/ITEM/image',options);assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/webp');assert.match(res.headers.get('cache-control'),/no-store/);assert.equal((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).format,'webp');
  assert.equal((await fetch(root+path+'/items/OTHER/image',options)).status,404);
  for(const [item,status] of [['NOIMAGE',404],['EXTERNAL',422],['REDIRECT',502],['SVG',422],['BAD',422]]) assert.equal((await fetch(root+'/api/invoices/IMAGES/items/'+item+'/image',options)).status,status,item);
  imageMode='denied';assert.equal((await fetch(root+path+'/items/ITEM/image',options)).status,403);imageMode='ok';
  for(const [mode,status] of [['forbidden',403],['invalid',502],['down',502]]) {pdfMode=mode;res=await fetch(root+path+'/pdf',options);assert.equal(res.status,status);assert.ok(!(await res.text()).includes('SECRET'));}
  assert.equal((await fetch(root+path+'/print',options)).status,200); // PDF engine down, native HTML still works
  pdfMode='forbidden';assert.equal((await fetch(root+path+'/print',options)).status,403);pdfMode='ok';
  res=await fetch(root+path+'/print',options);assert.equal(res.status,200);assert.match(res.headers.get('content-security-policy'),/default-src 'none'/);assert.equal(res.headers.get('x-frame-options'),'SAMEORIGIN');const html=await res.text();assert.match(html,/ЧЕРНОВА/);assert.match(html,/120,00 EUR/);assert.match(html,/data:image\/webp;base64/);for(const bad of ['SECRET_TOKEN','onclick=','<script','<iframe','untrusted.invalid','192.0.2.10'])assert.ok(!html.includes(bad),bad);assert.ok(html.includes('<dt>IBAN / номер на сметка</dt><dd>Не е попълнено</dd>'));assert.match(html,/@page\{size:A4/);
  assert.equal((await fetch(root+path+'/pdf',{...options,method:'POST'})).status,405);
  browser=await chromium.launch({headless:true,executablePath:process.env.NOTA_TEST_CHROME||'/usr/bin/google-chrome'});
  const context=await browser.newContext({viewport:{width:1440,height:1100}});const browserLogin=await context.request.post(root+'/api/auth/login',{headers:{Origin:root},data:{user:'employee@example.test',password:'fixture-only'}});assert.equal(browserLogin.status(),200);await context.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedInvoice=text;}}});Object.defineProperty(navigator,'share',{value:async data=>{window.sharedInvoice={title:data.title,url:data.url,file:data.files?.[0]?.name,type:data.files?.[0]?.type};}});Object.defineProperty(navigator,'canShare',{value:()=>true});});const page=await context.newPage();const pageErrors=[];page.on('console',msg=>{if(msg.type()==='error')console.error('Browser console:',msg.text().slice(0,600))});page.on('pageerror',e=>{pageErrors.push(e.message);console.error('Browser error:',e.message)});
  await page.goto(root+'/invoices/MEDIA-1');await page.getByRole('button',{name:'Изтегли PDF',exact:true}).waitFor();await page.locator('.item-thumbnail img').first().waitFor({state:'visible'});await page.screenshot({path:'tmp/pdfs/detail-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Копирай номер на фактура',exact:true}).click();
  await page.waitForFunction(()=>window.copiedInvoice==='MEDIA-1');
  await page.getByRole('button',{name:'Сподели',exact:true}).click();await page.waitForFunction(()=>window.sharedInvoice);
  const share=await page.evaluate(()=>window.sharedInvoice);assert.equal(share.file,'CHERNOVA-MEDIA-1.pdf');assert.equal(share.type,'application/pdf');assert.equal(share.url,undefined);
  await page.getByRole('button',{name:'Преглед на PDF',exact:true}).click();
  await page.locator('.pdf-canvas-viewer canvas').waitFor();await page.locator('.pdf-page-scroll[aria-busy=false]').waitFor();await page.locator('.pdf-page-scroll canvas').waitFor({state:'visible'});
  assert.match(await page.locator('.pdf-page-controls').innerText(),/1 \/ 2/);assert.equal(await page.locator('.pdf-dialog[open]').count(),1);await page.screenshot({path:'tmp/pdfs/preview-desktop.png'});
  await page.getByRole('button',{name:'Следваща страница'}).click();await page.locator('.pdf-page-scroll[aria-busy=false]').waitFor();assert.match(await page.locator('.pdf-page-controls').innerText(),/2 \/ 2/);
  await page.getByRole('button',{name:'Затвори прегледа'}).click();
  await page.setViewportSize({width:820,height:1180});await page.screenshot({path:'tmp/pdfs/detail-tablet.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:'tmp/pdfs/detail-mobile.png',fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no page-level horizontal overflow');
  await page.getByRole('button',{name:'Преглед на PDF',exact:true}).click();await page.locator('.pdf-page-scroll canvas').waitFor({state:'visible'});await page.locator('.pdf-page-scroll[aria-busy=false]').waitFor();await page.screenshot({path:'tmp/pdfs/preview-mobile.png'});await page.keyboard.press('Escape');await page.evaluate(()=>document.documentElement.dataset.theme='dark');await page.waitForTimeout(250);await page.screenshot({path:'tmp/pdfs/detail-dark.png',fullPage:true});
  await page.goto(root+path+'/print');await page.screenshot({path:'tmp/pdfs/fallback-print.png',fullPage:true});
  await page.goto(erp+'/render');await page.waitForFunction(()=>window.ready);const texts=await page.evaluate(()=>window.texts);assert.equal(texts.length,2);assert.match(texts[0],/Fixture bank/);assert.match(texts[0],/IBAN.*?Не е попълнено/);assert.match(texts[0],/BIC \/ SWIFT.*?Не е попълнено/);for(const text of texts){assert.match(text,/ЧЕРНОВА/);assert.match(text,/Не е окончателно издадена фактура/);assert.match(text,/Тестов клиент/);assert.match(text,/120,00 EUR/);}await page.setViewportSize({width:760,height:1050});await page.screenshot({path:'tmp/pdfs/pdf-render.png',fullPage:true});assert.deepEqual(pageErrors,[]);
  assert.ok(!requests.some(r=>r.path==='/must-never-be-followed'));assert.ok(requests.every(r=>!r.authorization));assert.ok(requests.filter(r=>r.path!=='/api/method/login').every(r=>r.cookie==='sid=media-employee'));assert.ok(requests.every(r=>r.method==='GET'||r.path==='/api/method/login'));
  res=await fetch(root+'/api/invoices/FINAL/pdf',options);assert.equal(res.status,200);assert.equal(res.headers.get('x-invoice-draft'),'false');assert.doesNotMatch(res.headers.get('content-disposition'),/DRAFT/);
  console.log('PASS: employee-only PDF/print/images, native permissions, draft labels on every A4 page, Cyrillic text, preserved values, no ERP URLs/scripts in fallback, no off-origin redirects, no writes; desktop/mobile/dark and PDF screenshots in tmp/pdfs.');
} catch(e){console.error(e);console.error(logs.slice(-5000));process.exitCode=1;}
finally{await browser?.close();next.kill();fixture.closeAllConnections();fixture.close();}
