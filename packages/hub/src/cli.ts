#!/usr/bin/env node

import { HubServer } from './server/hub-server.js';
import { SmartHubServer } from './server/smart-hub-server.js';
import { createProvider } from './llm/provider.js';
import { DashboardApi } from './api/dashboard.js';
import { createTunnel, printShareInfo, type TunnelResult } from './tunnel/index.js';

const DEFAULT_PORT = 9876;
const DEFAULT_DASHBOARD_PORT = 9877;

interface ParsedArgs {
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

  return {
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
  };
}

function printBanner(config: ParsedArgs, shareUrl?: string) {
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
  WebSocket:      ws://${config.host}:${config.port}
  Dashboard:      ${config.dashboard ? `http://localhost:${config.dashboardPort}` : 'disabled (use --dashboard to enable)'}
  Share Mode:     ${config.share ? 'enabled' : 'disabled (use --share to enable)'}
`);
}

function printHelp() {
  console.log(`
Intent Hub - Team-based LLM Coordination Platform

Usage:
  intent-hub [options]

Options:
  --port=<number>           WebSocket port (default: 9876)
  --host=<string>           Host to bind to (default: 0.0.0.0)
  --mode=<mode>             Server mode: simple | smart (default: smart)
  --llm=<provider>          LLM provider: openai | anthropic | mock (default: mock)
  --api-key=<key>           API key for LLM provider (or use env vars)
  --no-negotiate            Disable auto-negotiation
  --dashboard               Enable web dashboard
  --dashboard-port=<number> Dashboard HTTP port (default: 9877)
  --share                   Enable Live Share mode (creates public URL)
  --tunnel=<provider>       Tunnel provider: auto | localtunnel | cloudflared (default: auto)
  --help                    Show this help message

Live Share Mode (--share):
  Creates a public URL that team members can use to connect.
  No network configuration needed - works through NAT/firewalls.
  
  Example:
    intent-hub --share --llm=openai
    # Outputs: wss://intent-hub-abc123.loca.lt
    # Share this URL with your team!

Environment Variables:
  OPENAI_API_KEY            OpenAI API key
  ANTHROPIC_API_KEY         Anthropic API key

Examples:
  intent-hub --share                              # Quick team session
  intent-hub --share --llm=openai --dashboard     # Full featured
  intent-hub --port=9876 --mode=smart --llm=mock  # Local testing
`);
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  const config = parseArgs();
  
  let tunnel: TunnelResult | null = null;
  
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
    dashboard?.stop();
    server.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
