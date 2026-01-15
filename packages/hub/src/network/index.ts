export { 
  runServerDiagnostics, 
  runClientDiagnostics, 
  formatDiagnosticsReport,
  type DiagnosticResult,
  type DiagnosticsReport,
} from './diagnostics.js';

export { 
  allowFirewall, 
  printFirewallInstructions,
  type FirewallResult,
} from './firewall.js';

export { 
  MdnsAdvertiser, 
  MdnsBrowser, 
  discoverHubs,
  formatDiscoveredHubs,
  type HubServiceInfo,
  type DiscoveredHub,
} from './mdns.js';
