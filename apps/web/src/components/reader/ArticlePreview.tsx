import type { ArticlePreviewState } from './articleStreamHandler';

const LABEL_CLASS = 'mb-1.5 text-xs font-medium text-muted-foreground';

/**
 * What is known about the video while its article has no text yet: what
 * it is about, who speaks, and then the outline. The article replaces it
 * as soon as its first words arrive.
 */
export default function ArticlePreview({ overview, headings }: ArticlePreviewState) {
  const speakers = overview?.speakers ?? [];
  return (
    <div className="mt-6 space-y-5 font-sans text-[15px] leading-relaxed text-foreground/80">
      {overview != null && overview.about !== '' && (
        <p className="text-[17px] leading-[1.8]">{overview.about}</p>
      )}
      {speakers.length > 0 && (
        <div>
          <p className={LABEL_CLASS}>Who speaks</p>
          <ul className="space-y-1">
            {speakers.map(({ name, role }, i) => (
              <li key={i}>
                <span className="font-medium text-foreground">{name}</span>
                {role !== '' && <span>: {role}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {headings.length > 0 && (
        <div>
          <p className={LABEL_CLASS}>Sections</p>
          <ol className="list-decimal space-y-1 pl-6">
            {headings.map((heading, i) => (
              <li key={i}>{heading}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
