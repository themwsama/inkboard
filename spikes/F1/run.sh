#!/bin/sh
# F1 scenarios: rename, move, atomic save, unmounted volume. Usage: run.sh <scratch dir>
set -u
B="$(dirname "$0")/target/release/inkboard-f1"
W="$1/f1-work"; rm -rf "$W"; mkdir -p "$W/sub"
j() { python3 -c "import json,sys;print(json.loads(sys.argv[1])[sys.argv[2]])" "$1" "$2"; }

echo "## same volume (APFS: $(diskutil info / | awk -F: '/File System Personality/{gsub(/^ +/,"",$2);print $2}'))"
printf 'v1' > "$W/a.txt"
ID=$("$B" bookmark "$W/a.txt" "$W/a.bm"); echo "identity: $ID" | sed "s#$W#<W>#g"
U=$(j "$ID" volumeUuid); FID=$(j "$ID" fileId)
mv "$W/a.txt" "$W/b.txt"; echo "rename a->b:      resolve $("$B" resolve "$W/a.bm" | sed "s#$W#<W>#g")  lookup $("$B" lookup "$U" "$FID" | sed "s#$W#<W>#g")"
mv "$W/b.txt" "$W/sub/c.txt"; echo "move b->sub/c:    resolve $("$B" resolve "$W/a.bm" | sed "s#$W#<W>#g")  lookup $("$B" lookup "$U" "$FID" | sed "s#$W#<W>#g")"
printf 'v2-in-place' > "$W/sub/c.txt"; echo "in-place write:   resolve $("$B" resolve "$W/a.bm" | sed "s#$W#<W>#g")  lookup $("$B" lookup "$U" "$FID" | sed "s#$W#<W>#g")  ino now $(stat -f %i "$W/sub/c.txt")"
# The core re-creates a stale bookmark (07 §2 step 2); do the same before each atomic save.
r() { "$B" resolve "$1" | sed "s#$W#<W>#g"; }
l() { "$B" lookup "$U" "$1" | sed "s#$W#<W>#g"; }
"$B" bookmark "$W/sub/c.txt" "$W/c.bm" >/dev/null
printf 'v3-atomic' > "$W/sub/.c.tmp"; mv -f "$W/sub/.c.tmp" "$W/sub/c.txt"
echo "rename-over save (refreshed bm): resolve $(r "$W/c.bm")  old-id lookup $(l "$FID")  ino $FID -> $(stat -f %i "$W/sub/c.txt")"
FID=$(stat -f %i "$W/sub/c.txt"); "$B" bookmark "$W/sub/c.txt" "$W/c.bm" >/dev/null
printf 'v3b' > "$W/sub/.c.tmp"; mv -f "$W/sub/.c.tmp" "$W/sub/c.txt"; mv "$W/sub/c.txt" "$W/d.txt"
echo "rename-over save then move:      resolve $(r "$W/c.bm")  old-id lookup $(l "$FID")"
FID=$(stat -f %i "$W/d.txt"); "$B" bookmark "$W/d.txt" "$W/d.bm" >/dev/null
printf 'v4-replace' > "$W/d.new"; "$B" replace "$W/d.txt" "$W/d.new" >/dev/null
echo "NSFileManager replaceItem:       resolve $(r "$W/d.bm")  old-id lookup $(l "$FID")  ino $FID -> $(stat -f %i "$W/d.txt")"
FID=$(stat -f %i "$W/d.txt"); "$B" bookmark "$W/d.txt" "$W/d.bm" >/dev/null
printf 'v4b' > "$W/d.new"; "$B" replace "$W/d.txt" "$W/d.new" >/dev/null; mv "$W/d.txt" "$W/e.txt"
echo "replaceItem then move:           resolve $(r "$W/d.bm")  old-id lookup $(l "$FID")"
echo "UF_TRACKED document id:          before $("$B" track "$W/e.txt")"
printf 'v5' > "$W/.e.tmp"; mv -f "$W/.e.tmp" "$W/e.txt"
echo "  after rename-over save:        $("$B" track "$W/e.txt")"
rm "$W/e.txt"; echo "deleted:                         resolve $(r "$W/d.bm")  lookup $(l "$FID")"

echo "## removable volume (DMG)"
hdiutil create -quiet -size 8m -fs APFS -volname InkF1 "$W/vol.dmg" || exit 1
M="$W/mnt"; mkdir -p "$M"
hdiutil attach -quiet -nobrowse -mountpoint "$M" "$W/vol.dmg" || exit 1
printf 'on dmg' > "$M/x.txt"
IDV=$("$B" bookmark "$M/x.txt" "$W/x.bm"); echo "identity: $IDV"
UV=$(j "$IDV" volumeUuid); FV=$(j "$IDV" fileId)
mv "$M/x.txt" "$M/y.txt"; echo "mounted, renamed: resolve $("$B" resolve "$W/x.bm" | sed "s#$W#<W>#g")  lookup $("$B" lookup "$UV" "$FV" | sed "s#$W#<W>#g")"
hdiutil detach -quiet "$M" || exit 1
echo "unmounted:        resolve $("$B" resolve "$W/x.bm" | sed "s#$W#<W>#g")  lookup $("$B" lookup "$UV" "$FV")  still-unmounted=$( [ -e "$M/y.txt" ] && echo no || echo yes)"
rm -rf "$W"
