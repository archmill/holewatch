/**
 * A fake Pi-hole v6 and AdGuard Home server with made-up data, for trying the
 * app, taking screenshots and developing without a real server.
 *
 *   npm run demo                 listen on port 8080
 *   npm run demo -- --port 9000  listen on another port
 *
 * Then, in the app's Connect tab, add:
 *   Pi-hole:       http://<this computer's address>:8080  password: demo
 *   AdGuard Home:  http://<this computer's address>:8080  username: admin  password: demo
 *
 * Both fake servers share one port: Pi-hole answers under /api and AdGuard Home
 * under /control. Everything is generated in memory; nothing is read from or
 * sent to any real server. Changes you make in the app (pausing blocking,
 * adding rules) last until the server stops. Don't expose it to the internet.
 *
 * The fake servers themselves are in `src/demo/fakeServers.mjs`, shared with the
 * app's demo mode.
 */
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createFakeServers, PASSWORD, USERNAME } from '../src/demo/fakeServers.mjs';

// ---- HTTP server --------------------------------------------------------------

export function createDemoServer() {
  const handle = createFakeServers();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const readBody = async () => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString('utf8');
      return text ? JSON.parse(text) : {};
    };

    try {
      const [status, body, plain] = await handle(req, url, readBody);
      res.statusCode = status;
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (body === undefined) return res.end();
      if (plain) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.end(String(body));
      }
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(body));
    } catch (error) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end(error instanceof Error ? error.message : 'Bad request');
    }
  });
  return server;
}

function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && net.family === 'IPv4' && !net.internal)
    .map((net) => net.address);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const portFlag = process.argv.indexOf('--port');
  const port = portFlag !== -1 ? Number(process.argv[portFlag + 1]) : 8080;
  createDemoServer().listen(port, '0.0.0.0', () => {
    const addresses = lanAddresses();
    console.log(`HoleWatch demo server running on port ${port}. Everything here is made-up data.\n`);
    console.log('In the app, open Connect and add:');
    for (const address of addresses.length ? addresses : ['<this computer\'s address>']) {
      console.log(`  Pi-hole        http://${address}:${port}   password: ${PASSWORD}`);
      console.log(`  AdGuard Home   http://${address}:${port}   username: ${USERNAME}   password: ${PASSWORD}`);
    }
    console.log('\nPress Ctrl+C to stop.');
  });
}
