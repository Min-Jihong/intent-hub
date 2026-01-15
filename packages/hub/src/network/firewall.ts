import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export interface FirewallResult {
  success: boolean;
  message: string;
  requiresSudo: boolean;
}

export async function allowFirewall(port: number): Promise<FirewallResult> {
  const platform = process.platform;

  if (platform === 'darwin') {
    return allowFirewallMacOS(port);
  }

  if (platform === 'win32') {
    return allowFirewallWindows(port);
  }

  return allowFirewallLinux(port);
}

async function allowFirewallMacOS(port: number): Promise<FirewallResult> {
  const nodePath = process.execPath;
  
  try {
    await execAsync(`/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate`);
  } catch {
    return {
      success: false,
      message: '방화벽 상태를 확인할 수 없습니다',
      requiresSudo: false,
    };
  }

  const command = `sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "${nodePath}" --unblockapp "${nodePath}"`;
  
  console.log('\n🔓 macOS 방화벽 설정 중...');
  console.log('다음 명령을 실행합니다 (sudo 권한 필요):');
  console.log(`\n  ${command}\n`);

  try {
    await execAsync(command);
    return {
      success: true,
      message: 'Node.js가 방화벽에 허용되었습니다',
      requiresSudo: true,
    };
  } catch (err) {
    return {
      success: false,
      message: `방화벽 설정 실패. 수동으로 실행하세요:\n${command}`,
      requiresSudo: true,
    };
  }
}

async function allowFirewallWindows(port: number): Promise<FirewallResult> {
  const ruleName = 'Intent Hub';
  const command = `netsh advfirewall firewall add rule name="${ruleName}" dir=in action=allow protocol=tcp localport=${port}`;

  console.log('\n🔓 Windows 방화벽 설정 중...');
  console.log('다음 명령을 실행합니다 (관리자 권한 필요):');
  console.log(`\n  ${command}\n`);

  try {
    await execAsync(command);
    return {
      success: true,
      message: `방화벽 규칙 "${ruleName}"이 추가되었습니다 (포트 ${port})`,
      requiresSudo: true,
    };
  } catch (err) {
    return {
      success: false,
      message: `방화벽 설정 실패. 관리자 권한으로 실행하세요:\n${command}`,
      requiresSudo: true,
    };
  }
}

async function allowFirewallLinux(port: number): Promise<FirewallResult> {
  const ufwAvailable = await commandExists('ufw');
  const firewalldAvailable = await commandExists('firewall-cmd');

  if (ufwAvailable) {
    const command = `sudo ufw allow ${port}/tcp`;
    console.log('\n🔓 UFW 방화벽 설정 중...');
    console.log(`\n  ${command}\n`);

    try {
      await execAsync(command);
      return {
        success: true,
        message: `UFW에서 포트 ${port} 허용됨`,
        requiresSudo: true,
      };
    } catch {
      return {
        success: false,
        message: `방화벽 설정 실패. 수동으로 실행하세요:\n${command}`,
        requiresSudo: true,
      };
    }
  }

  if (firewalldAvailable) {
    const command = `sudo firewall-cmd --add-port=${port}/tcp --permanent && sudo firewall-cmd --reload`;
    console.log('\n🔓 Firewalld 설정 중...');
    console.log(`\n  ${command}\n`);

    try {
      await execAsync(command);
      return {
        success: true,
        message: `Firewalld에서 포트 ${port} 허용됨`,
        requiresSudo: true,
      };
    } catch {
      return {
        success: false,
        message: `방화벽 설정 실패. 수동으로 실행하세요:\n${command}`,
        requiresSudo: true,
      };
    }
  }

  return {
    success: false,
    message: '지원되는 방화벽을 찾을 수 없습니다 (ufw, firewalld)',
    requiresSudo: false,
  };
}

async function commandExists(cmd: string): Promise<boolean> {
  try {
    await execAsync(`which ${cmd}`);
    return true;
  } catch {
    return false;
  }
}

export function printFirewallInstructions(port: number): void {
  const platform = process.platform;

  console.log('\n📋 수동 방화벽 설정 방법:\n');

  if (platform === 'darwin') {
    console.log('macOS:');
    console.log('  1. 시스템 환경설정 > 보안 및 개인 정보 보호 > 방화벽');
    console.log('  2. "방화벽 옵션" 클릭');
    console.log('  3. "+" 버튼으로 Node.js 또는 터미널 앱 추가');
    console.log('  또는:');
    console.log(`  sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add $(which node)`);
  } else if (platform === 'win32') {
    console.log('Windows (관리자 PowerShell):');
    console.log(`  New-NetFirewallRule -DisplayName "Intent Hub" -Direction Inbound -LocalPort ${port} -Protocol TCP -Action Allow`);
  } else {
    console.log('Linux (UFW):');
    console.log(`  sudo ufw allow ${port}/tcp`);
    console.log('\nLinux (Firewalld):');
    console.log(`  sudo firewall-cmd --add-port=${port}/tcp --permanent`);
    console.log('  sudo firewall-cmd --reload');
  }

  console.log('');
}
