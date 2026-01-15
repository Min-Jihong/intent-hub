import Bonjour, { type Service } from 'bonjour-service';
import { getLocalNetworkInfo } from '../utils/network.js';

const SERVICE_TYPE = 'intenthub';
const SERVICE_PROTOCOL = 'tcp';

export interface HubServiceInfo {
  name: string;
  host: string;
  ip: string;
  port: number;
  connectedUsers: number;
  startedAt: number;
}

export class MdnsAdvertiser {
  private bonjour: Bonjour;
  private service: Service | null = null;
  private serviceInfo: HubServiceInfo;

  constructor(
    private port: number,
    private hubName?: string
  ) {
    this.bonjour = new Bonjour();
    const { localIp } = getLocalNetworkInfo();
    const hostname = process.env['HOSTNAME'] || process.env['COMPUTERNAME'] || 'unknown';
    
    this.serviceInfo = {
      name: hubName || `intent-hub-${hostname}`,
      host: hostname,
      ip: localIp || '127.0.0.1',
      port,
      connectedUsers: 0,
      startedAt: Date.now(),
    };
  }

  start(): void {
    this.service = this.bonjour.publish({
      name: this.serviceInfo.name,
      type: SERVICE_TYPE,
      protocol: SERVICE_PROTOCOL,
      port: this.port,
      txt: {
        host: this.serviceInfo.host,
        ip: this.serviceInfo.ip,
        users: '0',
        started: String(this.serviceInfo.startedAt),
      },
    });

    console.log(`[mDNS] 서비스 광고 시작: ${this.serviceInfo.name} (${this.serviceInfo.ip}:${this.port})`);
  }

  updateUserCount(count: number): void {
    this.serviceInfo.connectedUsers = count;
    if (this.service) {
      this.stop();
      this.start();
    }
  }

  stop(): void {
    if (this.service) {
      this.bonjour.unpublishAll();
      this.service = null;
      console.log('[mDNS] 서비스 광고 중지');
    }
  }

  destroy(): void {
    this.stop();
    this.bonjour.destroy();
  }

  getServiceInfo(): HubServiceInfo {
    return { ...this.serviceInfo };
  }
}

export interface DiscoveredHub {
  name: string;
  host: string;
  ip: string;
  port: number;
  url: string;
  connectedUsers: number;
}

export class MdnsBrowser {
  private bonjour: Bonjour;
  private discoveredHubs: Map<string, DiscoveredHub> = new Map();
  private onDiscoveryCallback?: (hub: DiscoveredHub) => void;
  private onLostCallback?: (name: string) => void;

  constructor() {
    this.bonjour = new Bonjour();
  }

  browse(
    onDiscovery?: (hub: DiscoveredHub) => void,
    onLost?: (name: string) => void
  ): void {
    this.onDiscoveryCallback = onDiscovery;
    this.onLostCallback = onLost;

    const browser = this.bonjour.find({ type: SERVICE_TYPE, protocol: SERVICE_PROTOCOL });

    browser.on('up', (service) => {
      const hub = this.parseService(service);
      if (hub) {
        this.discoveredHubs.set(hub.name, hub);
        this.onDiscoveryCallback?.(hub);
      }
    });

    browser.on('down', (service) => {
      const name = service.name;
      this.discoveredHubs.delete(name);
      this.onLostCallback?.(name);
    });
  }

  private parseService(service: Service): DiscoveredHub | null {
    try {
      const txt = service.txt as Record<string, string> || {};
      const ip = txt['ip'] || service.addresses?.[0] || service.host;
      
      if (!ip || !service.port) {
        return null;
      }

      return {
        name: service.name,
        host: txt['host'] || service.host || 'unknown',
        ip,
        port: service.port,
        url: `ws://${ip}:${service.port}`,
        connectedUsers: parseInt(txt['users'] || '0', 10),
      };
    } catch {
      return null;
    }
  }

  getDiscoveredHubs(): DiscoveredHub[] {
    return Array.from(this.discoveredHubs.values());
  }

  stop(): void {
    this.bonjour.destroy();
  }
}

export async function discoverHubs(timeoutMs: number = 3000): Promise<DiscoveredHub[]> {
  return new Promise((resolve) => {
    const browser = new MdnsBrowser();
    const hubs: DiscoveredHub[] = [];

    browser.browse((hub) => {
      hubs.push(hub);
    });

    setTimeout(() => {
      browser.stop();
      resolve(hubs);
    }, timeoutMs);
  });
}

export function formatDiscoveredHubs(hubs: DiscoveredHub[]): string {
  if (hubs.length === 0) {
    return `
╔═══════════════════════════════════════════════════════════════╗
║                    🔍 허브 탐색 결과                            ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  발견된 허브가 없습니다.                                        ║
║                                                               ║
║  확인사항:                                                     ║
║  • 같은 네트워크에 허브 서버가 실행 중인가요?                    ║
║  • 서버에서 --advertise 옵션을 사용했나요?                      ║
║  • 수동 연결: intent-hub connect ws://IP:9876                  ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
`;
  }

  const lines: string[] = [];
  lines.push('');
  lines.push('╔═══════════════════════════════════════════════════════════════╗');
  lines.push('║                    🔍 허브 탐색 결과                            ║');
  lines.push('╠═══════════════════════════════════════════════════════════════╣');
  lines.push('║                                                               ║');

  hubs.forEach((hub, index) => {
    const num = index + 1;
    lines.push(`║  ${num}. ${hub.name}`.padEnd(64) + '║');
    lines.push(`║     주소: ${hub.url}`.padEnd(64) + '║');
    lines.push(`║     호스트: ${hub.host} | 사용자: ${hub.connectedUsers}명`.padEnd(64) + '║');
    lines.push('║                                                               ║');
  });

  lines.push('╠═══════════════════════════════════════════════════════════════╣');
  lines.push('║  연결하려면: intent-hub connect <번호 또는 URL>                 ║');
  lines.push('╚═══════════════════════════════════════════════════════════════╝');
  lines.push('');

  return lines.join('\n');
}
