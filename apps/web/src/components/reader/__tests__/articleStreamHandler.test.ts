import { createArticleStreamHandler, sectionHeadings } from '../articleStreamHandler';

function setup(events: unknown[]) {
  const setters = {
    setContent: jest.fn(),
    setHasLatex: jest.fn(),
    setSectionsTotal: jest.fn(),
    setSectionsReady: jest.fn(),
    onSection: jest.fn(),
    setPreview: jest.fn(),
    onGenerating: jest.fn(),
  };
  const handler = createArticleStreamHandler(setters);
  events.forEach(handler.onEvent);
  return { setters, handler };
}

const section = (index: number, hasLatex = false) => ({
  section: index,
  topic: `Topic ${index}`,
  body: `Body ${index}`,
  hasLatex,
});

describe('createArticleStreamHandler', () => {
  it('reports the start of the generation without touching the content', () => {
    const { setters } = setup([{ phase: 'generating' }]);
    expect(setters.onGenerating).toHaveBeenCalledTimes(1);
    expect(setters.setContent).not.toHaveBeenCalled();
  });

  it.each([{ phase: 'planning', sectionsTotal: 3 }, { delta: 'Hi' }])(
    'does not report %o as the start',
    (event) => {
      expect(setup([event]).setters.onGenerating).not.toHaveBeenCalled();
    }
  );

  it('appends the deltas of a cache replay', () => {
    const { handler } = setup([{ delta: 'Hello' }, { delta: ' world' }, { type: 'done' }]);
    expect(handler.getState()).toEqual({ content: 'Hello world', sawDone: true, error: null });
  });

  it('puts sections in order, whichever finishes first', () => {
    const { setters, handler } = setup([
      { phase: 'planning', sectionsTotal: 3 },
      section(2),
      section(0, true),
    ]);
    expect(setters.setSectionsTotal).toHaveBeenCalledWith(3);
    expect(setters.setSectionsReady).toHaveBeenLastCalledWith(2);
    expect(setters.setHasLatex).not.toHaveBeenCalled();
    expect(handler.getState().content).toBe('## Topic 0\n\nBody 0\n\n## Topic 2\n\nBody 2');
  });

  it('keeps the latest overview, and adds the outline to it', () => {
    const about = (text: string) => ({ overview: { about: text, speakers: [] } });
    const { setters, handler } = setup([
      about('A talk'),
      about('A talk on tides'),
      { phase: 'planning', sectionsTotal: 2, headings: ['One', 'Two'] },
    ]);
    expect(setters.setPreview.mock.calls.map(([preview]) => preview)).toEqual([
      { ...about('A talk'), headings: [] },
      { ...about('A talk on tides'), headings: [] },
      { ...about('A talk on tides'), headings: ['One', 'Two'] },
    ]);
    expect(handler.getState().content).toBe('');
  });

  it('shows a section while it is written, and counts it once it is finished', () => {
    const { setters, handler } = setup([
      { phase: 'planning', sectionsTotal: 2, headings: ['Topic 0', 'Topic 1'] },
      { ...section(0), body: 'Bo', isPartial: true },
    ]);
    expect(handler.getState().content).toBe('## Topic 0\n\nBo');
    expect(setters.setSectionsReady).toHaveBeenLastCalledWith(0);
    handler.onEvent(section(0));
    expect(handler.getState().content).toBe('## Topic 0\n\nBody 0');
    expect(setters.setSectionsReady).toHaveBeenLastCalledWith(1);
  });

  it('replaces the sections with the assembled article', () => {
    const { setters, handler } = setup([
      { phase: 'planning', sectionsTotal: 1 },
      section(0),
      { delta: 'The article' },
      { hasLatex: true },
    ]);
    expect(handler.getState().content).toBe('The article');
    expect(setters.setHasLatex).toHaveBeenLastCalledWith(true);
  });

  it('keeps the error', () => {
    expect(setup([{ error: 'Nope' }]).handler.getState()).toMatchObject({
      sawDone: false,
      error: 'Nope',
    });
  });
});

describe('sectionHeadings', () => {
  const first = { topic: 'First', body: 'Text\n\n### Detail', hasLatex: false };
  const last = { topic: 'Last', body: 'Text', hasLatex: false };

  it('lists the headings in reading order, whatever order the sections came in', () => {
    const headings = sectionHeadings({ 4: last, 0: first });
    expect(headings.map(({ label }) => label)).toEqual(['First', 'Detail', 'Last']);
    expect(new Set(headings.map(({ id }) => id)).size).toBe(3);
  });

  it('keeps the id of a heading when an earlier section arrives', () => {
    const [before] = sectionHeadings({ 4: last });
    expect(sectionHeadings({ 0: first, 4: last })).toContainEqual(before);
  });
});
