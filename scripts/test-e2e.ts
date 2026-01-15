import { WebSocketServer, WebSocket } from 'ws';

const PORT = 9878;

console.log('🧪 Direct Integration Test\n');
console.log('━'.repeat(50));

const clients = new Map<string, { socket: WebSocket; userId: string; username: string }>();
const locks = new Map<string, { userId: string; username: string }>();

const wss = new WebSocketServer({ port: PORT });
console.log(`[Server] Started on port ${PORT}`);

wss.on('connection', (socket) => {
  console.log('[Server] New connection');
  
  socket.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    console.log(`[Server] Received: ${msg.type}`);
    
    if (msg.type === 'agent:connect') {
      const sessionId = `ses_${Date.now()}`;
      clients.set(sessionId, {
        socket,
        userId: msg.payload.userId,
        username: msg.payload.username,
      });
      
      socket.send(JSON.stringify({
        type: 'hub:connected',
        timestamp: Date.now(),
        messageId: `msg_${Date.now()}`,
        payload: { sessionId, activeLocks: [] },
      }));
      console.log(`[Server] Client connected: ${msg.payload.username}`);
    }
    
    if (msg.type === 'agent:intent:submit') {
      const prompt = msg.payload.prompt.toLowerCase();
      let domain = 'general';
      
      if (prompt.includes('oauth') || prompt.includes('로그인') || prompt.includes('auth')) {
        domain = 'auth';
      } else if (prompt.includes('결제') || prompt.includes('payment')) {
        domain = 'payment';
      }
      
      let client: { socket: WebSocket; userId: string; username: string } | undefined;
      for (const c of clients.values()) {
        if (c.socket === socket) {
          client = c;
          break;
        }
      }
      if (!client) return;
      
      const existingLock = locks.get(domain);
      if (existingLock && existingLock.userId !== client.userId) {
        socket.send(JSON.stringify({
          type: 'hub:lock:blocked',
          timestamp: Date.now(),
          messageId: `msg_${Date.now()}`,
          payload: {
            intentId: `int_${Date.now()}`,
            blockedBy: [{ domain, username: existingLock.username, intentSummary: 'working' }],
          },
        }));
        console.log(`[Server] ${client.username} BLOCKED on ${domain} by ${existingLock.username}`);
      } else {
        locks.set(domain, { userId: client.userId, username: client.username });
        socket.send(JSON.stringify({
          type: 'hub:lock:acquired',
          timestamp: Date.now(),
          messageId: `msg_${Date.now()}`,
          payload: { intentId: `int_${Date.now()}`, domains: [domain] },
        }));
        console.log(`[Server] ${client.username} ACQUIRED lock on ${domain}`);
      }
    }
  });
});

async function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms));
}

async function runTest() {
  await sleep(300);
  
  console.log('\n[Test] Connecting Alice...');
  const alice = new WebSocket(`ws://localhost:${PORT}`);
  
  await new Promise<void>((resolve) => {
    alice.on('open', () => {
      alice.send(JSON.stringify({
        type: 'agent:connect',
        timestamp: Date.now(),
        messageId: 'msg_1',
        payload: { userId: 'alice', username: 'Alice', projectPath: '/p' },
      }));
    });
    alice.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'hub:connected') {
        console.log('[Test] Alice connected!');
        resolve();
      }
    });
  });
  
  console.log('[Test] Connecting Bob...');
  const bob = new WebSocket(`ws://localhost:${PORT}`);
  
  await new Promise<void>((resolve) => {
    bob.on('open', () => {
      bob.send(JSON.stringify({
        type: 'agent:connect',
        timestamp: Date.now(),
        messageId: 'msg_2',
        payload: { userId: 'bob', username: 'Bob', projectPath: '/p' },
      }));
    });
    bob.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'hub:connected') {
        console.log('[Test] Bob connected!');
        resolve();
      }
    });
  });
  
  const results: string[] = [];
  
  alice.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === 'hub:lock:acquired') {
      results.push(`Alice ACQUIRED ${msg.payload.domains.join(',')}`);
    } else if (msg.type === 'hub:lock:blocked') {
      results.push(`Alice BLOCKED`);
    }
  });
  
  bob.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === 'hub:lock:acquired') {
      results.push(`Bob ACQUIRED ${msg.payload.domains.join(',')}`);
    } else if (msg.type === 'hub:lock:blocked') {
      results.push(`Bob BLOCKED`);
    }
  });
  
  console.log('\n[Test] Alice: "Google OAuth 로그인"');
  alice.send(JSON.stringify({
    type: 'agent:intent:submit',
    timestamp: Date.now(),
    messageId: 'msg_3',
    payload: { prompt: 'Google OAuth 로그인' },
  }));
  await sleep(100);
  
  console.log('[Test] Bob: "로그인 세션 관리"');
  bob.send(JSON.stringify({
    type: 'agent:intent:submit',
    timestamp: Date.now(),
    messageId: 'msg_4',
    payload: { prompt: '로그인 세션 관리' },
  }));
  await sleep(100);
  
  console.log('[Test] Bob: "결제 기능"');
  bob.send(JSON.stringify({
    type: 'agent:intent:submit',
    timestamp: Date.now(),
    messageId: 'msg_5',
    payload: { prompt: '결제 기능' },
  }));
  await sleep(200);
  
  console.log('\n━'.repeat(50));
  console.log('Results:', results);
  
  const pass = results.includes('Alice ACQUIRED auth') &&
               results.includes('Bob BLOCKED') &&
               results.includes('Bob ACQUIRED payment');
               
  console.log(pass ? '\n✅ TEST PASSED!' : '\n❌ TEST FAILED');
  
  alice.close();
  bob.close();
  wss.close();
  process.exit(pass ? 0 : 1);
}

runTest().catch(console.error);
