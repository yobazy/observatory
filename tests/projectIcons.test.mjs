import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupIcon, hueOf, iconFor } from '../src/nebula/projectIcons.ts';

const garden = { name: 'garden', repo_path: '/p/garden' };
const PNG = 'data:image/png;base64,AAAA';
const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
const noSvg = (url) => !url.startsWith('data:image/svg');

describe("a project's icon", () => {
  it('the pick, else the repo logo, else a monogram in its colour or its own hue', () => {
    assert.deepEqual(iconFor(garden, { '/p/garden': { kind: 'emoji', value: '🌱' } }, { '/p/garden': PNG }), { kind: 'emoji', value: '🌱' });
    assert.deepEqual(iconFor(garden, {}, { '/p/garden': PNG }), { kind: 'image', value: PNG });
    assert.deepEqual(iconFor(garden, {}, {}, { '/p/garden': 'green' }), { kind: 'monogram', value: 'G', hue: 142 });
    assert.deepEqual(iconFor({ name: '_notes', repo_path: '/n' }, {}, {}), { kind: 'monogram', value: 'N', hue: hueOf('_notes') });
  });

  it('on two machines, the one with a pick wins over the other\'s logo', () => {
    const pc = { repo: '/home/me/garden', logo: PNG };
    const mac = { repo: '/Users/me/garden', picked: { '/Users/me/garden': { kind: 'emoji', value: '🌱' } }, logo: null };
    assert.deepEqual(groupIcon('garden', [pc, mac]), { kind: 'emoji', value: '🌱' });
    // The pick is the mac's for its own folder; another folder's pick doesn't count.
    const elsewhere = { ...mac, picked: { '/Users/me/other': { kind: 'emoji', value: '🌵' } } };
    assert.deepEqual(groupIcon('garden', [pc, elsewhere]), { kind: 'image', value: PNG });
  });

  it('a logo from either machine, then a colour picked on either', () => {
    assert.deepEqual(groupIcon('garden', [{ repo: '/a', logo: null }, { repo: '/b', logo: PNG }]), { kind: 'image', value: PNG });
    assert.deepEqual(groupIcon('garden', [{ repo: '/a' }, { repo: '/b', colors: { '/b': 'teal' } }]), { kind: 'monogram', value: 'G', hue: 176 });
    assert.deepEqual(groupIcon('garden', [{ repo: '/a' }]), { kind: 'monogram', value: 'G', hue: hueOf('garden') });
  });

  it("an image this screen can't draw is passed over for the next", () => {
    const picked = { repo: '/a', picked: { '/a': { kind: 'image', value: SVG } }, logo: SVG };
    assert.deepEqual(groupIcon('garden', [picked, { repo: '/b', logo: PNG }], noSvg), { kind: 'image', value: PNG });
    assert.deepEqual(groupIcon('garden', [picked], noSvg), { kind: 'monogram', value: 'G', hue: hueOf('garden') });
    assert.deepEqual(groupIcon('garden', [picked]), { kind: 'image', value: SVG });
  });
});
