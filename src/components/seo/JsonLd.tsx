interface JsonLdProps {
  data: Record<string, unknown>;
}

/** `<` cannot close the script element or open an HTML comment from inside the JSON text. */
function escapeForScript(json: string): string {
  return json.replace(/</g, "\\u003c");
}

export default function JsonLd({ data }: JsonLdProps): React.ReactElement {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: escapeForScript(JSON.stringify(data)) }}
    />
  );
}
