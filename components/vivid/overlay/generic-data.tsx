"use client"

export function GenericData({ data }: { data: unknown }) {
  if (!data) return <p className="text-14 text-muted-foreground">No data.</p>
  return (
    <pre className="text-12 text-muted-foreground bg-accent/10 p-4 rounded-lg overflow-auto max-h-80 border border-line-subtle">
      {JSON.stringify(data, null, 2)}
    </pre>
  )
}
