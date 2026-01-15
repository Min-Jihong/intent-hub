import { networkInterfaces } from 'os';

export interface NetworkInfo {
  localIp: string | null;
  allIps: string[];
}

export function getLocalNetworkInfo(): NetworkInfo {
  const nets = networkInterfaces();
  const allIps: string[] = [];
  let localIp: string | null = null;

  for (const name of Object.keys(nets)) {
    const netList = nets[name];
    if (!netList) continue;

    for (const net of netList) {
      const isIPv4External = net.family === 'IPv4' && !net.internal;
      if (isIPv4External) {
        allIps.push(net.address);
        
        if (!localIp) {
          localIp = net.address;
        }
        
        const isMacOSWifi = name === 'en0' || name === 'en1';
        if (isMacOSWifi) {
          localIp = net.address;
        }
      }
    }
  }

  return { localIp, allIps };
}

export function getTeamConnectUrl(port: number, host?: string): string {
  const { localIp } = getLocalNetworkInfo();
  
  if (host && host !== '0.0.0.0' && host !== '::') {
    return `ws://${host}:${port}`;
  }
  
  if (localIp) {
    return `ws://${localIp}:${port}`;
  }
  
  return `ws://localhost:${port}`;
}

export function getFirewallInstructions(port: number): string {
  const platform = process.platform;
  
  if (platform === 'darwin') {
    return `
┌─────────────────────────────────────────────────────────────────┐
│  ⚠️  macOS 방화벽 설정 필요                                      │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  다른 컴퓨터에서 연결이 안 되면:                                   │
│                                                                 │
│  1. 시스템 환경설정 > 네트워크 > 방화벽                            │
│  2. "들어오는 연결 허용" 팝업이 뜨면 "허용" 클릭                    │
│                                                                 │
│  또는 터미널에서:                                                 │
│  sudo /usr/libexec/ApplicationFirewall/socketfilterfw \\         │
│       --add /usr/local/bin/node                                  │
│                                                                 │
│  💡 --share 옵션 사용 시 방화벽 설정 불필요!                       │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘`;
  }
  
  if (platform === 'win32') {
    return `
┌─────────────────────────────────────────────────────────────────┐
│  ⚠️  Windows 방화벽 설정 필요                                    │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  다른 컴퓨터에서 연결이 안 되면:                                   │
│                                                                 │
│  PowerShell (관리자):                                            │
│  New-NetFirewallRule -DisplayName "Intent Hub" \\                │
│    -Direction Inbound -LocalPort ${port} -Protocol TCP -Action Allow │
│                                                                 │
│  💡 --share 옵션 사용 시 방화벽 설정 불필요!                       │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘`;
  }
  
  // Linux
  return `
┌─────────────────────────────────────────────────────────────────┐
│  ⚠️  방화벽 설정 필요                                            │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  다른 컴퓨터에서 연결이 안 되면:                                   │
│                                                                 │
│  # Ubuntu/Debian:                                               │
│  sudo ufw allow ${port}/tcp                                         │
│                                                                 │
│  # CentOS/RHEL:                                                 │
│  sudo firewall-cmd --add-port=${port}/tcp --permanent               │
│  sudo firewall-cmd --reload                                     │
│                                                                 │
│  💡 --share 옵션 사용 시 방화벽 설정 불필요!                       │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘`;
}
