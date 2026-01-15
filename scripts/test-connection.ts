#!/usr/bin/env bun

import WebSocket from 'ws';
import { networkInterfaces } from 'os';

const PORT = 9876;

function getLocalIp(): string | null {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        if (name === 'en0' || name === 'en1') return net.address;
      }
    }
  }
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

const localIp = getLocalIp();

console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                    연결 테스트 도구                              ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  이 컴퓨터의 IP: ${localIp?.padEnd(15) || 'NOT FOUND      '}                            ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
`);

const mode = process.argv[2];
const targetUrl = process.argv[3];

if (mode === 'server') {
  console.log('🖥️  서버 모드로 실행...\n');
  
  const { WebSocketServer } = await import('ws');
  const wss = new WebSocketServer({ port: PORT, host: '0.0.0.0' });
  
  console.log(`✅ WebSocket 서버 시작됨`);
  console.log(`   - localhost:     ws://localhost:${PORT}`);
  console.log(`   - 같은 네트워크: ws://${localIp}:${PORT}`);
  console.log(`\n📡 연결 대기 중...\n`);
  
  wss.on('connection', (socket, req) => {
    const clientIp = req.socket.remoteAddress;
    console.log(`🔗 클라이언트 연결됨: ${clientIp}`);
    
    socket.on('message', (data) => {
      console.log(`📨 수신: ${data.toString()}`);
      socket.send(`서버 응답: ${data.toString()}`);
    });
    
    socket.on('close', () => {
      console.log(`❌ 클라이언트 연결 종료: ${clientIp}`);
    });
    
    socket.send('연결 성공!');
  });
  
  wss.on('error', (err) => {
    console.error('❌ 서버 에러:', err.message);
  });

} else if (mode === 'client') {
  if (!targetUrl) {
    console.log('❌ 사용법: bun run scripts/test-connection.ts client ws://IP:9876');
    process.exit(1);
  }
  
  console.log(`📱 클라이언트 모드로 실행...`);
  console.log(`   연결 대상: ${targetUrl}\n`);
  
  const ws = new WebSocket(targetUrl);
  
  ws.on('open', () => {
    console.log('✅ 연결 성공!');
    ws.send('테스트 메시지');
  });
  
  ws.on('message', (data) => {
    console.log(`📨 수신: ${data.toString()}`);
    setTimeout(() => {
      ws.close();
      console.log('\n✅ 테스트 완료 - 연결 정상!');
      process.exit(0);
    }, 1000);
  });
  
  ws.on('error', (err) => {
    console.error(`❌ 연결 실패: ${err.message}`);
    process.exit(1);
  });
  
  ws.on('close', () => {
    console.log('연결 종료');
  });

} else {
  console.log(`
사용법:
  
  1️⃣  데스크톱 (서버)에서:
      bun run scripts/test-connection.ts server
      
  2️⃣  다른 컴퓨터 (클라이언트)에서:
      bun run scripts/test-connection.ts client ws://${localIp || 'SERVER_IP'}:${PORT}
      
  💡 서버에서 표시되는 "같은 네트워크" URL을 클라이언트에서 사용하세요.
`);
}
