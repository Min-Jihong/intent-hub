import { spawn } from 'child_process';
import { randomBytes } from 'crypto';

export interface TunnelOptions {
  port: number;
  subdomain?: string;
  provider?: 'localtunnel' | 'cloudflared' | 'auto';
}

export interface TunnelResult {
  url: string;
  wsUrl: string;
  provider: string;
  close: () => Promise<void>;
}

function generateSubdomain(): string {
  const id = randomBytes(4).toString('hex');
  return `intent-hub-${id}`;
}

async function commandExists(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    const process = spawn('which', [cmd], { stdio: 'ignore' });
    process.on('close', (code) => resolve(code === 0));
    process.on('error', () => resolve(false));
  });
}

async function createLocaltunnel(options: TunnelOptions): Promise<TunnelResult> {
  const localtunnel = await import('localtunnel').then(m => m.default);
  
  const subdomain = options.subdomain ?? generateSubdomain();
  
  const tunnel = await localtunnel({
    port: options.port,
    subdomain,
    allow_invalid_cert: true,
  });

  const url = tunnel.url;
  const wsUrl = url.replace('https://', 'wss://').replace('http://', 'ws://');

  return {
    url,
    wsUrl,
    provider: 'localtunnel',
    close: async () => {
      tunnel.close();
    },
  };
}

async function createCloudflaredTunnel(options: TunnelOptions): Promise<TunnelResult> {
  return new Promise((resolve, reject) => {
    const process = spawn('cloudflared', [
      'tunnel',
      '--url',
      `http://localhost:${options.port}`,
      '--no-autoupdate',
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let resolved = false;

    const handleOutput = (data: Buffer) => {
      const output = data.toString();
      const match = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match && !resolved) {
        resolved = true;
        const url = match[0];
        const wsUrl = url.replace('https://', 'wss://');
        resolve({
          url,
          wsUrl,
          provider: 'cloudflared',
          close: async () => {
            process.kill('SIGTERM');
          },
        });
      }
    };

    process.stdout?.on('data', handleOutput);
    process.stderr?.on('data', handleOutput);

    process.on('error', (err) => {
      if (!resolved) {
        reject(new Error(`Failed to start cloudflared: ${err.message}`));
      }
    });

    process.on('close', (code) => {
      if (!resolved) {
        reject(new Error(`cloudflared exited with code ${code}`));
      }
    });

    setTimeout(() => {
      if (!resolved) {
        process.kill('SIGTERM');
        reject(new Error('Timeout waiting for cloudflared tunnel'));
      }
    }, 30000);
  });
}

export async function createTunnel(options: TunnelOptions): Promise<TunnelResult> {
  const provider = options.provider ?? 'auto';

  if (provider === 'cloudflared' || provider === 'auto') {
    const hasCloudflared = await commandExists('cloudflared');
    if (hasCloudflared) {
      try {
        return await createCloudflaredTunnel(options);
      } catch (err) {
        if (provider === 'cloudflared') {
          throw err;
        }
        console.log('[Tunnel] cloudflared failed, falling back to localtunnel');
      }
    }
  }

  if (provider === 'localtunnel' || provider === 'auto') {
    try {
      return await createLocaltunnel(options);
    } catch (err) {
      throw new Error(`Failed to create tunnel: ${err}`);
    }
  }

  throw new Error(`Unknown tunnel provider: ${provider}`);
}

export function printShareInfo(tunnel: TunnelResult): void {
  console.log(`
╔═══════════════════════════════════════════════════════════════╗
║                    🔗 SHARE YOUR SESSION                      ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  Team members can connect using:                              ║
║                                                               ║
║  ${tunnel.wsUrl.padEnd(61)}║
║                                                               ║
║  Provider: ${tunnel.provider.padEnd(52)}║
║                                                               ║
║  Copy and share this URL with your team!                      ║
║                                                               ║
╚═══════════════════════════════════════════════════════════════╝
`);
}
