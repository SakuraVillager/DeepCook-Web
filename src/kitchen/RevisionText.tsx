export function RevisionText({ before, after }: { before?: string | null; after?: string | null }) {
  if ((before ?? '') === (after ?? '')) return before
  return <span className="k-ai-inline-change" data-ai-change tabIndex={-1}>
    {before && <del><span className="sr-only">删除：</span>{before}</del>}
    {after && <ins><span className="sr-only">新增：</span>{after}</ins>}
  </span>
}
