import { exec } from 'child_process';
import { promisify } from 'util';
import { createConnection } from 'net';
import WebSocket from 'ws';
import { getLocalNetworkInfo } from '../utils/network.js';

const execAsync = promisify(exec);

export interface DiagnosticResult {
  step: string;
  status: 'pass' | 'fail' | 'warn';
  message: string;
  solution?: string;
}

export interface DiagnosticsReport {
  results: DiagnosticResult[];
  summary: {
    passed: number;
    failed: number;
    warnings: number;
  };
  canConnect: boolean;
}

export async function runServerDiagnostics(port: number): Promise<DiagnosticsReport> {
  const results: DiagnosticResult[] = [];

  const networkInfo = getLocalNetworkInfo();
  if (networkInfo.localIp) {
    results.push({
      step: '네트워크 인터페이스',
      status: 'pass',
      message: `IP 주소: ${networkInfo.localIp}`,
    });
  } else {
    results.push({
      step: '네트워크 인터페이스',
      status: 'fail',
      message: '로컬 IP를 찾을 수 없습니다',
      solution: 'WiFi 또는 이더넷 연결을 확인하세요',
    });
  }

  const portAvailable = await checkPortAvailable(port);
  if (portAvailable) {
    results.push({
      step: '포트 사용 가능',
      status: 'pass',
      message: `포트 ${port} 사용 가능`,
    });
  } else {
    results.push({
      step: '포트 사용 가능',
      status: 'fail',
      message: `포트 ${port}이 이미 사용 중입니다`,
      solution: `다른 포트 사용: --port=9877 또는 기존 프로세스 종료`,
    });
  }

  const firewallResult = await checkFirewall(port);
  results.push(firewallResult);

  return createReport(results);
}

export async function runClientDiagnostics(targetUrl: string): Promise<DiagnosticsReport> {
  const results: DiagnosticResult[] = [];

  let url: URL;
  try {
    url = new URL(targetUrl);
    results.push({
      step: 'URL 파싱',
      status: 'pass',
      message: `호스트: ${url.hostname}, 포트: ${url.port || '80'}`,
    });
  } catch {
    results.push({
      step: 'URL 파싱',
      status: 'fail',
      message: `잘못된 URL 형식: ${targetUrl}`,
      solution: 'ws://IP주소:포트 형식으로 입력하세요 (예: ws://192.168.0.10:9876)',
    });
    return createReport(results);
  }

  const port = parseInt(url.port) || 9876;
  const tcpResult = await checkTcpConnection(url.hostname, port);
  results.push(tcpResult);

  if (tcpResult.status === 'pass') {
    const wsResult = await checkWebSocketConnection(targetUrl);
    results.push(wsResult);
  } else {
    results.push({
      step: 'WebSocket 연결',
      status: 'fail',
      message: 'TCP 연결 실패로 인해 건너뜀',
      solution: 'TCP 연결 문제를 먼저 해결하세요',
    });
  }

  return createReport(results);
}

async function checkPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createConnection({ port, host: '127.0.0.1' });
    server.on('connect', () => {
      server.destroy();
      resolve(false);
    });
    server.on('error', () => {
      resolve(true);
    });
  });
}

async function checkTcpConnection(host: string, port: number): Promise<DiagnosticResult> {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const socket = createConnection({ host, port, timeout: 5000 });

    socket.on('connect', () => {
      const latency = Date.now() - startTime;
      socket.destroy();
      resolve({
        step: 'TCP 연결',
        status: 'pass',
        message: `연결 성공 (${latency}ms)`,
      });
    });

    socket.on('timeout', () => {
      socket.destroy();
      resolve({
        step: 'TCP 연결',
        status: 'fail',
        message: '연결 시간 초과 (5초)',
        solution: '서버가 실행 중인지, 방화벽이 허용되어 있는지 확인하세요',
      });
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      socket.destroy();
      let solution = '서버가 실행 중인지 확인하세요';
      
      if (err.code === 'ECONNREFUSED') {
        solution = '서버가 실행되지 않았거나 포트가 다릅니다. 서버에서 intent-hub start 실행 확인';
      } else if (err.code === 'EHOSTUNREACH') {
        solution = '호스트에 도달할 수 없습니다. 같은 네트워크인지 확인하세요';
      } else if (err.code === 'ETIMEDOUT') {
        solution = '방화벽이 연결을 차단하고 있을 수 있습니다. 서버에서 intent-hub firewall --allow 실행';
      }

      resolve({
        step: 'TCP 연결',
        status: 'fail',
        message: `연결 실패: ${err.code || err.message}`,
        solution,
      });
    });
  });
}

async function checkWebSocketConnection(url: string): Promise<DiagnosticResult> {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const ws = new WebSocket(url, { handshakeTimeout: 5000 });

    ws.on('open', () => {
      const latency = Date.now() - startTime;
      ws.close();
      resolve({
        step: 'WebSocket 연결',
        status: 'pass',
        message: `핸드셰이크 성공 (${latency}ms)`,
      });
    });

    ws.on('error', (err) => {
      resolve({
        step: 'WebSocket 연결',
        status: 'fail',
        message: `핸드셰이크 실패: ${err.message}`,
        solution: '서버가 WebSocket을 지원하는지 확인하세요',
      });
    });

    setTimeout(() => {
      ws.terminate();
      resolve({
        step: 'WebSocket 연결',
        status: 'fail',
        message: '핸드셰이크 시간 초과',
        solution: '서버 상태를 확인하세요',
      });
    }, 6000);
  });
}

async function checkFirewall(port: number): Promise<DiagnosticResult> {
  const platform = process.platform;

  if (platform === 'darwin') {
    try {
      const { stdout } = await execAsync('/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate');
      const isEnabled = stdout.includes('enabled');
      
      if (!isEnabled) {
        return {
          step: '방화벽 상태',
          status: 'pass',
          message: 'macOS 방화벽 비활성화됨',
        };
      }

      return {
        step: '방화벽 상태',
        status: 'warn',
        message: 'macOS 방화벽 활성화됨',
        solution: `intent-hub firewall --allow 실행 또는\n시스템 환경설정 > 보안 및 개인 정보 보호 > 방화벽에서 허용`,
      };
    } catch {
      return {
        step: '방화벽 상태',
        status: 'warn',
        message: '방화벽 상태를 확인할 수 없습니다',
      };
    }
  }

  if (platform === 'win32') {
    try {
      const { stdout } = await execAsync('netsh advfirewall show currentprofile state');
      const isEnabled = stdout.toLowerCase().includes('on');
      
      if (!isEnabled) {
        return {
          step: '방화벽 상태',
          status: 'pass',
          message: 'Windows 방화벽 비활성화됨',
        };
      }

      return {
        step: '방화벽 상태',
        status: 'warn',
        message: 'Windows 방화벽 활성화됨',
        solution: `intent-hub firewall --allow 실행 (관리자 권한 필요)`,
      };
    } catch {
      return {
        step: '방화벽 상태',
        status: 'warn',
        message: '방화벽 상태를 확인할 수 없습니다',
      };
    }
  }

  return {
    step: '방화벽 상태',
    status: 'warn',
    message: '방화벽 상태 확인 미지원 (수동 확인 필요)',
    solution: `sudo ufw allow ${port}/tcp 또는 해당 배포판의 방화벽 설정 확인`,
  };
}

function createReport(results: DiagnosticResult[]): DiagnosticsReport {
  const summary = {
    passed: results.filter(r => r.status === 'pass').length,
    failed: results.filter(r => r.status === 'fail').length,
    warnings: results.filter(r => r.status === 'warn').length,
  };

  return {
    results,
    summary,
    canConnect: summary.failed === 0,
  };
}

export function formatDiagnosticsReport(report: DiagnosticsReport, mode: 'server' | 'client'): string {
  const title = mode === 'server' ? '서버 진단' : '연결 진단';
  const lines: string[] = [];

  lines.push('');
  lines.push('╔═══════════════════════════════════════════════════════════════╗');
  lines.push(`║                    🔍 ${title}                              ║`);
  lines.push('╠═══════════════════════════════════════════════════════════════╣');

  for (const result of report.results) {
    const icon = result.status === 'pass' ? '✅' : result.status === 'fail' ? '❌' : '⚠️';
    lines.push(`║  ${icon} ${result.step}: ${result.message}`.padEnd(64) + '║');
    
    if (result.solution) {
      const solutionLines = result.solution.split('\n');
      for (const solutionLine of solutionLines) {
        lines.push(`║     → ${solutionLine}`.padEnd(64) + '║');
      }
    }
  }

  lines.push('╠═══════════════════════════════════════════════════════════════╣');
  
  const { passed, failed, warnings } = report.summary;
  const summaryText = `통과: ${passed}, 실패: ${failed}, 경고: ${warnings}`;
  lines.push(`║  📊 결과: ${summaryText}`.padEnd(64) + '║');
  
  if (report.canConnect) {
    lines.push('║  🎉 연결 가능!'.padEnd(64) + '║');
  } else {
    lines.push('║  ⛔ 연결 불가 - 위의 문제를 해결하세요'.padEnd(64) + '║');
  }

  lines.push('╚═══════════════════════════════════════════════════════════════╝');
  lines.push('');

  return lines.join('\n');
}
