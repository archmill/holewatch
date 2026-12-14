/** DNS helpers for testing against a server running on this machine (Linux or WSL). */
import { createSocket } from 'node:dgram';
import { Resolver } from 'node:dns/promises';

/** A name in DNS wire format: each label prefixed by its length. */
function encodeName(name) {
  const labels = name.split('.').map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)]));
  return Buffer.concat([...labels, Buffer.from([0])]);
}

/** One answer record with class IN and a 1-second TTL. */
function record(name, type, data) {
  const fixed = Buffer.from([0, type, 0, 1, 0, 0, 0, 1, 0, data.length]);
  return Buffer.concat([name, fixed, data]);
}

/**
 * A stand-in upstream resolver that answers every A query with a documentation
 * address and everything else with no records, so test lookups never leave the machine.
 * A name listed in `cnames` is answered as an alias for another name.
 */
export async function startFakeUpstream({ cnames = {}, host = '127.0.0.1', port = 0 } = {}) {
  const socket = createSocket('udp4');
  socket.on('message', (query, sender) => {
    // The question ends after its name (a zero byte), type and class.
    let end = 12;
    const labels = [];
    while (query[end] !== 0) {
      labels.push(query.subarray(end + 1, end + 1 + query[end]).toString());
      end += query[end] + 1;
    }
    const question = query.subarray(12, end + 5);
    const isA = query.readUInt16BE(end + 1) === 1;
    const target = cnames[labels.join('.').toLowerCase()];

    const asked = Buffer.from([0xc0, 0x0c]); // points back at the name in the question
    const address = Buffer.from([192, 0, 2, 53]);
    const answers = [];
    if (target) answers.push(record(asked, 5, encodeName(target)));
    if (isA) answers.push(record(target ? encodeName(target) : asked, 1, address));

    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    header.writeUInt16BE(0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(answers.length, 6);
    socket.send(Buffer.concat([header, question, ...answers]), sender.port, sender.address);
  });
  await new Promise((resolve) => socket.bind(port, host, resolve));
  return { port: socket.address().port, close: () => socket.close() };
}

/**
 * Looks up `name` as if from the device at `from` (any 127.x.y.z address).
 * Returns the addresses in the answer, or the error code.
 */
export async function lookup(server, from, name) {
  const resolver = new Resolver({ timeout: 2000, tries: 2 });
  resolver.setServers([server]);
  resolver.setLocalAddress(from);
  try {
    return await resolver.resolve4(name);
  } catch (error) {
    return [error.code];
  }
}
