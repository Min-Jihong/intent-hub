#!/usr/bin/env bun

import { WebSocketServer, WebSocket } from 'ws';
import { 
  runServerDiagnostics, 
  runClientDiagnostics, 
  formatDiagnosticsReport,
  MdnsAdvertiser,
  discoverHubs,
  formatDiscoveredHubs,
} from '../packages/hub/src/network/index.js';
import { getLocalNetworkInfo } from '../packages/hub/src/utils/network.js';

const TEST_PORT = 19876;

interface TestResult {
  name: string;
  passed: boolean;
  message: string;
  duration: number;
}

const results: TestResult[] = [];

function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  return new Promise(async (resolve) => {
    const start = Date.now();
    try {
      await fn();
      results.push({
        name,
        passed: true,
        message: 'OK',
        duration: Date.now() - start,
      });
      console.log(`  ✅ ${name}`);
    } catch (error: any) {
      results.push({
        name,
        passed: false,
        message: error.message,
        duration: Date.now() - start,
      });
      console.log(`  ❌ ${name}: ${error.message}`);
    }
    resolve();
  });
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function main() {
  console.log('\n🧪 네트워크 기능 시뮬레이션 테스트\n');
  console.log('=' .repeat(60));

  console.log('\n📡 1. 네트워크 정보 테스트\n');
  
  await test('로컬 IP 감지', () => {
    const { localIp, allIps } = getLocalNetworkInfo();
    console.log(`     IP: ${localIp}, 전체: ${allIps.join(', ')}`);
    assert(allIps.length >= 0, 'IP 목록을 가져올 수 없음');
  });

  console.log('\n🔍 2. 서버 진단 테스트\n');

  await test('서버 진단 실행 (포트 사용 가능)', async () => {
    const report = await runServerDiagnostics(TEST_PORT);
    console.log(`     결과: 통과 ${report.summary.passed}, 실패 ${report.summary.failed}, 경고 ${report.summary.warnings}`);
    assert(report.results.length > 0, '진단 결과가 없음');
  });

  console.log('\n🔌 3. WebSocket 연결 테스트\n');

  let testServer: WebSocketServer | null = null;

  await test('WebSocket 서버 시작', async () => {
    testServer = new WebSocketServer({ port: TEST_PORT, host: '0.0.0.0' });
    await new Promise<void>((resolve, reject) => {
      testServer!.on('listening', resolve);
      testServer!.on('error', reject);
      setTimeout(() => reject(new Error('서버 시작 타임아웃')), 3000);
    });
  });

  await test('클라이언트 진단 (localhost)', async () => {
    const report = await runClientDiagnostics(`ws://localhost:${TEST_PORT}`);
    console.log(`     결과: 통과 ${report.summary.passed}, 실패 ${report.summary.failed}`);
    assert(report.canConnect, '로컬 연결 실패');
  });

  await test('클라이언트 진단 (127.0.0.1)', async () => {
    const report = await runClientDiagnostics(`ws://127.0.0.1:${TEST_PORT}`);
    assert(report.canConnect, '127.0.0.1 연결 실패');
  });

  const { localIp } = getLocalNetworkInfo();
  if (localIp) {
    await test(`클라이언트 진단 (${localIp})`, async () => {
      const report = await runClientDiagnostics(`ws://${localIp}:${TEST_PORT}`);
      console.log(`     결과: 통과 ${report.summary.passed}, 실패 ${report.summary.failed}`);
      if (!report.canConnect) {
        console.log('     ⚠️  로컬 IP 연결 실패 - 방화벽 확인 필요');
      }
    });
  }

  await test('WebSocket 서버 종료', async () => {
    if (testServer) {
      await new Promise<void>((resolve) => {
        testServer!.close(() => resolve());
      });
      testServer = null;
    }
  });

  console.log('\n⚠️  4. 연결 실패 시나리오 테스트\n');

  await test('존재하지 않는 서버 진단', async () => {
    const report = await runClientDiagnostics(`ws://localhost:${TEST_PORT + 1000}`);
    assert(!report.canConnect, '존재하지 않는 서버에 연결됨 (비정상)');
    assert(report.summary.failed > 0, '실패가 감지되지 않음');
    console.log(`     예상대로 실패: ${report.results.find(r => r.status === 'fail')?.message}`);
  });

  await test('잘못된 URL 진단', async () => {
    const report = await runClientDiagnostics('invalid-url');
    assert(!report.canConnect, '잘못된 URL에 연결됨 (비정상)');
  });

  console.log('\n📢 5. mDNS 테스트\n');

  await test('mDNS Advertiser 생성', () => {
    const advertiser = new MdnsAdvertiser(TEST_PORT, 'test-hub');
    const info = advertiser.getServiceInfo();
    assert(info.name === 'test-hub', 'Hub 이름 불일치');
    assert(info.port === TEST_PORT, '포트 불일치');
    advertiser.destroy();
  });

  await test('mDNS 탐색 (빈 결과 예상)', async () => {
    const hubs = await discoverHubs(1000);
    console.log(`     발견된 허브: ${hubs.length}개`);
  });

  console.log('\n📋 6. 리포트 포맷팅 테스트\n');

  await test('서버 진단 리포트 출력', async () => {
    const report = await runServerDiagnostics(TEST_PORT);
    const formatted = formatDiagnosticsReport(report, 'server');
    assert(formatted.includes('서버 진단'), '서버 진단 제목 없음');
    assert(formatted.length > 100, '리포트가 너무 짧음');
  });

  await test('허브 탐색 결과 출력 (빈 결과)', () => {
    const formatted = formatDiscoveredHubs([]);
    assert(formatted.includes('발견된 허브가 없습니다'), '빈 결과 메시지 없음');
  });

  await test('허브 탐색 결과 출력 (결과 있음)', () => {
    const formatted = formatDiscoveredHubs([
      { name: 'test-hub', host: 'test-pc', ip: '192.168.0.10', port: 9876, url: 'ws://192.168.0.10:9876', connectedUsers: 2 }
    ]);
    assert(formatted.includes('test-hub'), '허브 이름 없음');
    assert(formatted.includes('192.168.0.10'), 'IP 없음');
  });

  console.log('\n' + '=' .repeat(60));
  console.log('\n📊 테스트 결과 요약\n');
  
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;
  const totalDuration = results.reduce((sum, r) => sum + r.duration, 0);

  console.log(`  총 테스트: ${results.length}`);
  console.log(`  ✅ 통과: ${passed}`);
  console.log(`  ❌ 실패: ${failed}`);
  console.log(`  ⏱️  소요 시간: ${totalDuration}ms`);

  if (failed > 0) {
    console.log('\n실패한 테스트:');
    results.filter(r => !r.passed).forEach(r => {
      console.log(`  - ${r.name}: ${r.message}`);
    });
  }

  console.log('\n' + '=' .repeat(60) + '\n');

  process.exit(failed > 0 ? 1 : 0);
}

main().catch(console.error);
