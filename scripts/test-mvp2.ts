import { 
  Orchestrator, 
  type OrchestratorConfig,
  type IntentRequest,
} from '../packages/hub/dist/index.js';

console.log('🧪 MVP 2 - LLM Negotiation E2E Test\n');
console.log('━'.repeat(60));

class TestMockProvider {
  name = 'test-mock';

  async complete() {
    return { content: 'mock response', model: 'test' };
  }

  async completeJSON<T>(messages: Array<{ role: string; content: string }>): Promise<T> {
    const lastMessage = messages[messages.length - 1]?.content || '';
    
    if (lastMessage.includes('OAuth') || lastMessage.includes('oauth')) {
      return {
        domain: 'auth',
        subdomain: 'oauth',
        affectedFiles: ['src/auth/oauth.ts'],
        semanticTags: ['login', 'oauth', 'google'],
        estimatedScope: 'medium',
        dependencies: [],
        summary: 'OAuth implementation',
      } as T;
    }
    
    if (lastMessage.includes('세션') || lastMessage.includes('session')) {
      return {
        domain: 'auth',
        subdomain: 'session',
        affectedFiles: ['src/auth/session.ts'],
        semanticTags: ['session', 'login'],
        estimatedScope: 'medium',
        dependencies: ['auth'],
        summary: 'Session management',
      } as T;
    }

    if (lastMessage.includes('결제') || lastMessage.includes('payment')) {
      return {
        domain: 'payment',
        subdomain: 'checkout',
        affectedFiles: ['src/payment/checkout.ts'],
        semanticTags: ['payment', 'checkout'],
        estimatedScope: 'medium',
        dependencies: [],
        summary: 'Payment checkout',
      } as T;
    }
    
    return {
      domain: 'general',
      affectedFiles: [],
      semanticTags: [],
      estimatedScope: 'small',
      dependencies: [],
      summary: 'General task',
    } as T;
  }
}

async function runTest() {
  const provider = new TestMockProvider() as any;
  const notifications: Array<{ sessionId: string; event: string; data: any }> = [];
  
  const config: OrchestratorConfig = {
    useLLMAnalysis: true,
    autoNegotiate: false,
    conflictThreshold: 'medium',
  };

  const orchestrator = new Orchestrator(
    provider,
    config,
    (sessionId, event, data) => {
      notifications.push({ sessionId, event, data });
      console.log(`   📢 Notification to ${sessionId}: ${event}`);
    }
  );

  console.log('\n1️⃣  Alice: "Google OAuth 구현"\n');
  
  const aliceResponse = await orchestrator.processIntent({
    sessionId: 'ses_alice',
    userId: 'alice',
    username: 'Alice',
    prompt: 'Google OAuth 로그인 구현해줘',
  });
  console.log(`   Status: ${aliceResponse.status}`);
  console.log(`   Domain: ${aliceResponse.domains.join(', ')}`);
  console.log(`   Analysis: ${aliceResponse.analysis.summary}`);

  console.log('\n2️⃣  Bob: "세션 관리 구현" (같은 auth 도메인)\n');
  
  const bobResponse = await orchestrator.processIntent({
    sessionId: 'ses_bob',
    userId: 'bob',
    username: 'Bob',
    prompt: '로그인 세션 관리 기능 추가해줘',
  });
  console.log(`   Status: ${bobResponse.status}`);
  console.log(`   Domain: ${bobResponse.domains.join(', ')}`);
  if (bobResponse.blockedBy) {
    console.log(`   Blocked by: ${bobResponse.blockedBy.map(b => `${b.username} (${b.reason})`).join(', ')}`);
  }

  console.log('\n3️⃣  Carol: "결제 기능" (다른 도메인)\n');
  
  const carolResponse = await orchestrator.processIntent({
    sessionId: 'ses_carol',
    userId: 'carol',
    username: 'Carol',
    prompt: '결제 기능 추가해줘',
  });
  console.log(`   Status: ${carolResponse.status}`);
  console.log(`   Domain: ${carolResponse.domains.join(', ')}`);

  console.log('\n4️⃣  Alice 작업 완료 → Bob 재시도\n');
  
  orchestrator.completeIntent(aliceResponse.intentId, 'alice');
  console.log('   Alice completed her work');

  const bobRetry = await orchestrator.processIntent({
    sessionId: 'ses_bob',
    userId: 'bob',
    username: 'Bob',
    prompt: '로그인 세션 관리 기능 추가해줘',
  });
  console.log(`   Bob retry status: ${bobRetry.status}`);

  console.log('\n' + '━'.repeat(60));
  
  const status = orchestrator.getStatus();
  console.log(`\n📊 Orchestrator Status:`);
  console.log(`   Active intents: ${status.activeIntents}`);
  console.log(`   Active locks: ${status.activeLocks}`);

  const aliceApproved = aliceResponse.status === 'approved';
  const bobBlocked = bobResponse.status === 'blocked';
  const carolApproved = carolResponse.status === 'approved';
  const bobRetryApproved = bobRetry.status === 'approved';
  
  console.log('\n' + '━'.repeat(60));
  
  if (aliceApproved && bobBlocked && carolApproved && bobRetryApproved) {
    console.log('\n✅ MVP 2 Test PASSED!\n');
    console.log('   ✓ Alice approved (auth:oauth)');
    console.log('   ✓ Bob blocked (same domain conflict)');
    console.log('   ✓ Carol approved (different domain: payment)');
    console.log('   ✓ Bob retry approved (after Alice completed)');
  } else {
    console.log('\n❌ MVP 2 Test FAILED!\n');
    console.log(`   Alice: ${aliceResponse.status} (expected: approved)`);
    console.log(`   Bob: ${bobResponse.status} (expected: blocked)`);
    console.log(`   Carol: ${carolResponse.status} (expected: approved)`);
    console.log(`   Bob retry: ${bobRetry.status} (expected: approved)`);
  }

  process.exit(aliceApproved && bobBlocked && carolApproved && bobRetryApproved ? 0 : 1);
}

runTest().catch(console.error);
