#!/usr/bin/env node

import { HubServer } from './server/hub-server.js';
import { SmartHubServer } from './server/smart-hub-server.js';
import { createProvider } from './llm/provider.js';
import { DashboardApi } from './api/dashboard.js';
import { createTunnel, printShareInfo, type TunnelResult } from './tunnel/index.js';
import { getLocalNetworkInfo, getFirewallInstructions } from './utils/network.js';
import { 
  runServerDiagnostics, 
  runClientDiagnostics, 
  formatDiagnosticsReport,
  allowFirewall,
  printFirewallInstructions as printFirewallHelp,
  discoverHubs,
  formatDiscoveredHubs,
  MdnsAdvertiser,
} from './network/index.js';

const DEFAULT_PORT = 9876;
const DEFAULT_DASHBOARD_PORT = 9877;

interface ParsedArgs {
  command: 'start' | 'diagnose' | 'discover' | 'firewall' | 'connect' | 'help';
  port: number;
  host: string;
  mode: 'simple' | 'smart';
  llmProvider: 'openai' | 'anthropic' | 'mock';
  apiKey?: string;
  autoNegotiate: boolean;
  dashboard: boolean;
  dashboardPort: number;
  share: boolean;
  tunnelProvider: 'localtunnel' | 'cloudflared' | 'auto';
  advertise: boolean;
  target?: string;
  diagMode?: 'server' | 'client';
}

function parseArgs(): ParsedArgs {
  const args = process.argv.slice(2);
  
  const getArg = (name: string): string | undefined => {
    const arg = args.find(a => a.startsWith(`--${name}=`));
    return arg?.split('=')[1];
  };

  const hasFlag = (name: string): boolean => {
    return args.includes(`--${name}`);
  };

  const firstArg = args[0] || '';
  let command: ParsedArgs['command'] = 'start';
  
  if (firstArg === 'diagnose') command = 'diagnose';
  else if (firstArg === 'discover') command = 'discover';
  else if (firstArg === 'firewall') command = 'firewall';
  else if (firstArg === 'connect') command = 'connect';
  else if (firstArg === 'help' || hasFlag('help') || args.includes('-h')) command = 'help';

  let target: string | undefined;
  let diagMode: 'server' | 'client' | undefined;

  if (command === 'diagnose') {
    if (hasFlag('server')) {
      diagMode = 'server';
    } else if (hasFlag('client')) {
      diagMode = 'client';
      target = args.find(a => a.startsWith('ws://') || a.startsWith('wss://'));
    }
  } else if (command === 'connect') {
    target = args[1];
  }

  return {
    command,
    port: parseInt(getArg('port') ?? String(DEFAULT_PORT), 10),
    host: getArg('host') ?? '0.0.0.0',
    mode: (getArg('mode') as 'simple' | 'smart') ?? 'smart',
    llmProvider: (getArg('llm') as 'openai' | 'anthropic' | 'mock') ?? 'mock',
    apiKey: getArg('api-key') ?? process.env['OPENAI_API_KEY'] ?? process.env['ANTHROPIC_API_KEY'],
    autoNegotiate: !hasFlag('no-negotiate'),
    dashboard: hasFlag('dashboard'),
    dashboardPort: parseInt(getArg('dashboard-port') ?? String(DEFAULT_DASHBOARD_PORT), 10),
    share: hasFlag('share'),
    tunnelProvider: (getArg('tunnel') as 'localtunnel' | 'cloudflared' | 'auto') ?? 'auto',
    advertise: hasFlag('advertise'),
    target,
    diagMode,
  };
}

function printBanner(config: ParsedArgs, shareUrl?: string) {
  const { localIp } = getLocalNetworkInfo();
  const teamConnectUrl = localIp ? `ws://${localIp}:${config.port}` : `ws://localhost:${config.port}`;
  
  console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                                                               ║
║   ██╗███╗   ██╗████████╗███████╗███╗   ██╗████████╗           ║
║   ██║████╗  ██║╚══██╔══╝██╔════╝████╗  ██║╚══██╔══╝           ║
║   ██║██╔██╗ ██║   ██║   █████╗  ██╔██╗ ██║   ██║              ║
║   ██║██║╚██╗██║   ██║   ██╔══╝  ██║╚██╗██║   ██║              ║
║   ██║██║ ╚████║   ██║   ███████╗██║ ╚████║   ██║              ║
║   ╚═╝╚═╝  ╚═══╝   ╚═╝   ╚══════╝╚═╝  ╚═══╝   ╚═╝              ║
║                         HUB                                   ║
║                                                               ║
║   Team-based LLM Coordination Platform                        ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝

  Mode:           ${config.mode}
  LLM Provider:   ${config.llmProvider}
  Auto-Negotiate: ${config.autoNegotiate}
  Dashboard:      ${config.dashboard ? `http://localhost:${config.dashboardPort}` : 'disabled (use --dashboard to enable)'}
  mDNS 광고:      ${config.advertise ? '활성화' : '비활성화 (use --advertise to enable)'}

╔═══════════════════════════════════════════════════════════════╗
║                    🔗 팀원 연결 정보                            ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  이 컴퓨터 IP:  ${(localIp || 'NOT FOUND').padEnd(20)}                       ║
║                                                               ║
║  같은 네트워크 팀원 연결 URL:                                    ║
║  ${teamConnectUrl.padEnd(45)}            ║
║                                                               ║
║  💡 다른 네트워크라면 --share 옵션 사용                          ║
║  💡 자동 탐지를 원하면 --advertise 옵션 사용                      ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
`);

  if (!config.share) {
    console.log(getFirewallInstructions(config.port));
  }
}

function printHelp() {
  console.log(`
Intent Hub - Team-based LLM Coordination Platform

Usage:
  intent-hub [command] [options]

Commands:
  start (default)     Start the hub server
  diagnose            Diagnose network connectivity issues
  discover            Find hub servers on local network (via mDNS)
  firewall            Configure firewall to allow connections
  connect <url>       Connect to a hub server as client
  help                Show this help message

Server Options (for 'start' command):
  --port=<number>           WebSocket port (default: 9876)
  --host=<string>           Host to bind to (default: 0.0.0.0)
  --mode=<mode>             Server mode: simple | smart (default: smart)
  --llm=<provider>          LLM provider: openai | anthropic | mock (default: mock)
  --api-key=<key>           API key for LLM provider (or use env vars)
  --no-negotiate            Disable auto-negotiation
  --dashboard               Enable web dashboard
  --dashboard-port=<number> Dashboard HTTP port (default: 9877)
  --share                   Enable Live Share mode (creates public URL)
  --tunnel=<provider>       Tunnel provider: auto | localtunnel | cloudflared
  --advertise               Advertise server via mDNS for auto-discovery

Diagnose Options:
  --server                  Run server-side diagnostics
  --client <url>            Run client-side diagnostics against a hub URL

Examples:
  # Start server with auto-discovery
  intent-hub start --advertise

  # Find servers on network
  intent-hub discover

  # Diagnose connection issues (server side)
  intent-hub diagnose --server

  # Diagnose connection issues (client side)
  intent-hub diagnose --client ws://192.168.0.10:9876

  # Allow through firewall
  intent-hub firewall --allow

  # Quick team session with public URL
  intent-hub start --share --llm=openai

Environment Variables:
  OPENAI_API_KEY            OpenAI API key
  ANTHROPIC_API_KEY         Anthropic API key
`);
}

async function handleDiagnose(config: ParsedArgs): Promise<void> {
  if (config.diagMode === 'server') {
    console.log('\n🔍 서버 진단 실행 중...\n');
    const report = await runServerDiagnostics(config.port);
    console.log(formatDiagnosticsReport(report, 'server'));
  } else if (config.diagMode === 'client' && config.target) {
    console.log(`\n🔍 연결 진단 실행 중: ${config.target}\n`);
    const report = await runClientDiagnostics(config.target);
    console.log(formatDiagnosticsReport(report, 'client'));
  } else {
    console.log(`
사용법:
  intent-hub diagnose --server              서버 측 진단
  intent-hub diagnose --client ws://IP:PORT 클라이언트 측 연결 진단
`);
  }
}

async function handleDiscover(): Promise<void> {
  console.log('\n🔍 같은 네트워크에서 Intent Hub 탐색 중...\n');
  const hubs = await discoverHubs(5000);
  console.log(formatDiscoveredHubs(hubs));
}

async function handleFirewall(config: ParsedArgs): Promise<void> {
  const args = process.argv.slice(2);
  
  if (args.includes('--allow')) {
    const result = await allowFirewall(config.port);
    if (result.success) {
      console.log(`\n✅ ${result.message}\n`);
    } else {
      console.log(`\n❌ ${result.message}\n`);
      printFirewallHelp(config.port);
    }
  } else {
    printFirewallHelp(config.port);
  }
}

async function handleConnect(config: ParsedArgs): Promise<void> {
  if (!config.target) {
    const hubs = await discoverHubs(3000);
    if (hubs.length > 0) {
      console.log(formatDiscoveredHubs(hubs));
      console.log('연결하려면: intent-hub connect <URL>\n');
    } else {
      console.log(`
사용법:
  intent-hub connect ws://IP:PORT

또는 먼저 허브를 탐색하세요:
  intent-hub discover
`);
    }
    return;
  }

  console.log(`\n연결 테스트: ${config.target}\n`);
  const report = await runClientDiagnostics(config.target);
  console.log(formatDiagnosticsReport(report, 'client'));
  
  if (report.canConnect) {
    console.log(`✅ 연결 가능! 에이전트 클라이언트에서 이 URL을 사용하세요:\n   ${config.target}\n`);
  }
}

async function handleStart(config: ParsedArgs): Promise<void> {
  let tunnel: TunnelResult | null = null;
  let mdnsAdvertiser: MdnsAdvertiser | null = null;
  
  let server: HubServer | SmartHubServer;
  let dashboard: DashboardApi | null = null;

  if (config.mode === 'smart') {
    const provider = createProvider(config.llmProvider, config.apiKey);
    
    const smartServer = new SmartHubServer({
      port: config.port,
      host: config.host,
      llmProvider: provider,
      orchestratorConfig: {
        useLLMAnalysis: config.llmProvider !== 'mock',
        autoNegotiate: config.autoNegotiate,
        conflictThreshold: 'medium',
      },
    });
    
    server = smartServer;

    if (config.dashboard) {
      dashboard = new DashboardApi({
        port: config.dashboardPort,
        hubServer: smartServer,
      });
    }
  } else {
    server = new HubServer({ port: config.port, host: config.host });
    
    if (config.dashboard) {
      console.log('[Dashboard] Warning: Dashboard requires smart mode. Use --mode=smart to enable.');
    }
  }
  
  server.start();
  dashboard?.start();

  if (config.advertise) {
    mdnsAdvertiser = new MdnsAdvertiser(config.port);
    mdnsAdvertiser.start();
  }
  
  printBanner(config);
  
  if (config.share) {
    console.log('[Share] Creating tunnel...');
    try {
      tunnel = await createTunnel({
        port: config.port,
        provider: config.tunnelProvider,
      });
      printShareInfo(tunnel);
    } catch (err) {
      console.error('[Share] Failed to create tunnel:', err);
      console.log('[Share] Falling back to local mode. Team members need network access to connect.');
    }
  }

  const shutdown = async () => {
    console.log('\n[Hub] Shutting down...');
    if (tunnel) {
      console.log('[Share] Closing tunnel...');
      await tunnel.close();
    }
    if (mdnsAdvertiser) {
      mdnsAdvertiser.destroy();
    }
    dashboard?.stop();
    server.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function main() {
  const config = parseArgs();

  switch (config.command) {
    case 'help':
      printHelp();
      break;
    case 'diagnose':
      await handleDiagnose(config);
      break;
    case 'discover':
      await handleDiscover();
      break;
    case 'firewall':
      await handleFirewall(config);
      break;
    case 'connect':
      await handleConnect(config);
      break;
    case 'start':
    default:
      await handleStart(config);
      break;
  }
}

main();
