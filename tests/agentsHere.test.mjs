import test from 'node:test';
import assert from 'node:assert/strict';
import { installStep, missingAgent } from '../src/nebula/agentsHere.ts';

const mac = (over = {}) => ({ found: [], offPath: [], profile: '~/.zprofile', ...over });

test('someone with only Codex is offered Codex, not told to install Claude Code', () => {
  assert.deepEqual(missingAgent(mac({ found: ['codex'] }), 'claude'), { is: 'other', others: ['codex'] });
  assert.equal(missingAgent(mac({ found: ['codex'] }), 'codex'), null);
});

test("OpenCode is found under nebula's own name for it", () => {
  assert.equal(missingAgent(mac({ found: ['opencode'] }), 'open_code'), null);
  assert.deepEqual(missingAgent(mac({ found: ['opencode'] }), 'claude'), { is: 'other', others: ['open_code'] });
});

test('with none installed, the agent new tasks start on is the one to install', () => {
  assert.deepEqual(missingAgent(mac(), 'claude'), { is: 'none', first: 'claude' });
  assert.deepEqual(missingAgent(mac(), 'codex'), { is: 'none', first: 'codex' });
});

test("nothing is called missing when the shell couldn't say, or for an agent that isn't built in", () => {
  assert.equal(missingAgent(null, 'claude'), null);
  assert.equal(missingAgent(mac(), 'custom'), null);
});

test("one installed off the PATH gets the line that adds it, not the installer again", () => {
  assert.deepEqual(missingAgent(mac({ offPath: ['claude'] }), 'claude'), {
    is: 'path',
    command: `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile`,
    others: [],
  });
});

test("Claude Code's install line adds its folder to the PATH only where it's missing", () => {
  assert.equal(
    installStep('claude', mac()).command,
    `curl -fsSL https://claude.ai/install.sh | bash && echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile`,
  );
  assert.equal(installStep('claude', mac({ profile: null })).command, 'curl -fsSL https://claude.ai/install.sh | bash');
});
