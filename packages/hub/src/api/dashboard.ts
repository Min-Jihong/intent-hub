import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import type { SmartHubServer } from '../server/smart-hub-server.js';

export interface DashboardApiOptions {
  port: number;
  hubServer: SmartHubServer;
}

export class DashboardApi {
  private server: ReturnType<typeof createServer> | null = null;

  constructor(private options: DashboardApiOptions) {}

  start(): void {
    this.server = createServer((req, res) => {
      this.handleRequest(req, res);
    });

    this.server.listen(this.options.port, () => {
      console.log(`[Dashboard] API running on http://localhost:${this.options.port}`);
    });
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://localhost:${this.options.port}`);

    if (url.pathname === '/api/status') {
      this.handleStatus(res);
    } else if (url.pathname === '/api/clients') {
      this.handleClients(res);
    } else if (url.pathname === '/') {
      this.handleDashboard(res);
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  }

  private handleStatus(res: ServerResponse): void {
    const status = this.options.hubServer.getOrchestratorStatus();
    const clients = this.options.hubServer.getConnectedClients();

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'running',
      orchestrator: status,
      connectedUsers: clients.length,
      users: clients.map(c => ({
        username: c.username,
        connectedAt: c.connectedAt,
      })),
    }));
  }

  private handleClients(res: ServerResponse): void {
    const clients = this.options.hubServer.getConnectedClients();

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      count: clients.length,
      clients: clients.map(c => ({
        sessionId: c.sessionId,
        userId: c.userId,
        username: c.username,
        projectPath: c.projectPath,
        connectedAt: c.connectedAt,
        connectedFor: Math.round((Date.now() - c.connectedAt) / 1000),
      })),
    }));
  }

  private handleDashboard(res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(DASHBOARD_HTML);
  }
}

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Intent Hub Dashboard</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
      color: #e4e4e4;
      min-height: 100vh;
      padding: 2rem;
    }
    .container { max-width: 1200px; margin: 0 auto; }
    h1 {
      font-size: 2.5rem;
      margin-bottom: 0.5rem;
      background: linear-gradient(90deg, #00d9ff, #00ff88);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .subtitle { color: #888; margin-bottom: 2rem; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 1.5rem;
      margin-bottom: 2rem;
    }
    .card {
      background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 12px;
      padding: 1.5rem;
    }
    .card h2 {
      font-size: 1rem;
      color: #888;
      margin-bottom: 1rem;
      text-transform: uppercase;
      letter-spacing: 1px;
    }
    .stat {
      font-size: 3rem;
      font-weight: bold;
      color: #00ff88;
    }
    .stat.warn { color: #ffaa00; }
    .stat.error { color: #ff4444; }
    .user-list { list-style: none; }
    .user-item {
      display: flex;
      align-items: center;
      padding: 0.75rem;
      background: rgba(255,255,255,0.03);
      border-radius: 8px;
      margin-bottom: 0.5rem;
    }
    .user-avatar {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: linear-gradient(135deg, #00d9ff, #00ff88);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: bold;
      margin-right: 1rem;
    }
    .user-info { flex: 1; }
    .user-name { font-weight: 500; }
    .user-time { font-size: 0.85rem; color: #888; }
    .status-badge {
      padding: 0.25rem 0.75rem;
      border-radius: 20px;
      font-size: 0.75rem;
      text-transform: uppercase;
    }
    .status-active {
      background: rgba(0,255,136,0.2);
      color: #00ff88;
    }
    .refresh-btn {
      background: rgba(0,217,255,0.2);
      color: #00d9ff;
      border: 1px solid rgba(0,217,255,0.3);
      padding: 0.5rem 1rem;
      border-radius: 6px;
      cursor: pointer;
      font-size: 0.9rem;
    }
    .refresh-btn:hover { background: rgba(0,217,255,0.3); }
    .empty { color: #666; font-style: italic; padding: 1rem; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Intent Hub</h1>
    <p class="subtitle">Team-based LLM Coordination Platform</p>
    
    <div class="grid">
      <div class="card">
        <h2>Connected Users</h2>
        <div class="stat" id="userCount">-</div>
      </div>
      <div class="card">
        <h2>Active Intents</h2>
        <div class="stat" id="intentCount">-</div>
      </div>
      <div class="card">
        <h2>Active Locks</h2>
        <div class="stat" id="lockCount">-</div>
      </div>
    </div>

    <div class="card">
      <h2>Team Members</h2>
      <button class="refresh-btn" onclick="refresh()">Refresh</button>
      <ul class="user-list" id="userList">
        <li class="empty">No users connected</li>
      </ul>
    </div>
  </div>

  <script>
    async function refresh() {
      try {
        const res = await fetch('/api/status');
        const data = await res.json();
        
        document.getElementById('userCount').textContent = data.connectedUsers;
        document.getElementById('intentCount').textContent = data.orchestrator.activeIntents;
        document.getElementById('lockCount').textContent = data.orchestrator.activeLocks;
        
        const list = document.getElementById('userList');
        if (data.users.length === 0) {
          list.innerHTML = '<li class="empty">No users connected</li>';
        } else {
          list.innerHTML = data.users.map(u => \`
            <li class="user-item">
              <div class="user-avatar">\${u.username[0].toUpperCase()}</div>
              <div class="user-info">
                <div class="user-name">\${u.username}</div>
                <div class="user-time">Connected \${formatTime(u.connectedAt)}</div>
              </div>
              <span class="status-badge status-active">Active</span>
            </li>
          \`).join('');
        }
      } catch (e) {
        console.error('Failed to fetch status:', e);
      }
    }
    
    function formatTime(ts) {
      const diff = Math.round((Date.now() - ts) / 1000);
      if (diff < 60) return diff + 's ago';
      if (diff < 3600) return Math.round(diff/60) + 'm ago';
      return Math.round(diff/3600) + 'h ago';
    }
    
    refresh();
    setInterval(refresh, 5000);
  </script>
</body>
</html>`;
