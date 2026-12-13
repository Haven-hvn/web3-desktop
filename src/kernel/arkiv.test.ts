import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseArkivRow } from "./arkiv.ts";

function row(over: Record<string, unknown>) {
  return {
    $key: "0xabc1000000000000000000000000000000000001",
    $owner: "0x1111111111111111111111111111111111111111",
    $createdAt: 5,
    $attributes: { grp: "haven.file.full", title: "Song" },
    ...over,
  };
}

describe("parseArkivRow mime precedence", () => {
  it("falls back to the payload media mime when the record has none", () => {
    const e = parseArkivRow(row({ payload: { media: { mime: 4, piece: "bafypiece", size: 123 } } }));
    assert.equal(e?.mime, 4);
    assert.equal(e?.mimeType, "audio/mpeg");
    assert.equal(e?.media?.mime, 4);
  });

  it("record attribute mime wins over payload media mime", () => {
    const e = parseArkivRow(
      row({
        $attributes: { grp: "haven.file.full", title: "Pic", mime: 7 },
        payload: { media: { mime: 4, piece: "x" } },
      }),
    );
    assert.equal(e?.mime, 7);
    assert.equal(e?.mimeType, "image/png");
  });

  it("payload content type wins over both mimes", () => {
    const e = parseArkivRow(row({ payload: { ct: "audio/ogg", media: { mime: 4, piece: "x" } } }));
    assert.equal(e?.mimeType, "audio/ogg");
  });

  it("rejects rows without a key or group", () => {
    assert.equal(parseArkivRow({}), null);
    assert.equal(parseArkivRow({ $key: "0x1", $attributes: {} }), null);
  });
});
