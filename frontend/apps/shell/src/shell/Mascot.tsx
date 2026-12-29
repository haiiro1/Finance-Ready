/** The raccoon and what it says; without a text it only keeps the page company. */
export function Mascot({ text, large = false }: { text: string | null; large?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      {text && (
        <p className="max-w-60 rounded-2xl rounded-br bg-straw px-4 py-3 font-semibold text-straw-foreground">
          {text}
        </p>
      )}
      <img
        src="/logo.webp"
        alt=""
        width={128}
        height={128}
        className={`h-20 w-20 flex-none ${large ? 'lg:h-28 lg:w-28' : ''}`}
      />
    </div>
  );
}
