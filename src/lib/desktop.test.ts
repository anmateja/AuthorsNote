import { describe, expect, it } from 'vitest';
import { dirName, fileName, parseDoc, parseProject, serializeDoc, serializeProject } from './desktop';

const content = { type: 'doc', content: [{ type: 'paragraph' }] };

describe('.nwd files', () => {
  it('round-trip', () => {
    const doc = { title: 'A', content, wordCount: 3, createdAt: 1, updatedAt: 2 };
    expect(parseDoc(serializeDoc(doc))).toEqual(doc);
  });

  it('keep the history ID, and do without one', () => {
    const doc = { title: 'A', content, wordCount: 3, createdAt: 1, updatedAt: 2 };
    expect(parseDoc(serializeDoc({ ...doc, historyId: 'h1' })).historyId).toBe('h1');
    expect(parseDoc(serializeDoc({ ...doc, sceneMarker: '~x~' })).sceneMarker).toBe('~x~');
    expect(parseDoc(serializeDoc(doc)).historyId).toBeUndefined();
    expect(serializeDoc(doc)).not.toContain('historyId');
    expect(parseDoc(JSON.stringify({ format: 'nanowriter', content, historyId: 5 })).historyId).toBeUndefined();
  });

  it('reject other JSON', () => {
    expect(() => parseDoc('{"hello":1}')).toThrow("isn't an AuthorsNote document");
    expect(() => parseDoc('{"format":"nanowriter","content":{"type":"nope"}}')).toThrow();
  });

  it('fill in missing fields', () => {
    expect(parseDoc(JSON.stringify({ format: 'nanowriter', content })).title).toBe('Untitled document');
  });
});

describe('project.json', () => {
  it('round-trips, dropping anything machine-specific', () => {
    const project = { id: 'p', name: 'N', description: 'D', goals: { '2026-11': 5 }, createdAt: 1 };
    const text = serializeProject({ ...project, dirPath: 'C:/x', status: 'ready' } as never);
    expect(text).not.toContain('C:/x');
    expect(parseProject(text)).toEqual(project);
  });

  it('rejects other JSON', () => {
    expect(() => parseProject('{"name":"x"}')).toThrow("isn't an AuthorsNote project");
  });
});

describe('paths', () => {
  it('splits Windows and forward-slash paths', () => {
    expect(fileName(String.raw`C:\Users\me\Chapter 1.nwd`)).toBe('Chapter 1.nwd');
    expect(dirName(String.raw`C:\Users\me\Chapter 1.nwd`)).toBe(String.raw`C:\Users\me`);
    expect(dirName('/home/me/a.nwd')).toBe('/home/me');
  });
});
