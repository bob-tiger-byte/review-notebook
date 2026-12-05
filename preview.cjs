const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const files = {
  'index.html':'text/html; charset=utf-8',
  'app.js':'text/javascript; charset=utf-8',
  'sw.js':'text/javascript; charset=utf-8',
  'style.css':'text/css; charset=utf-8',
  'manifest.webmanifest':'application/manifest+json',
  'icon.png':'image/png',
  'specification.html':'text/html; charset=utf-8'
};
const server = http.createServer((req,res) => {
  const file = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html';
  if (!Object.hasOwn(files,file)) { res.writeHead(404).end(); return; }
  fs.readFile(path.join(__dirname,file),(error,data) => {
    if (error) { res.writeHead(404).end(); return; }
    res.writeHead(200,{'Content-Type':files[file],'Cache-Control':'no-cache'}).end(data);
  });
});
server.listen(4173,'127.0.0.1',() => console.log('http://127.0.0.1:4173/'));
