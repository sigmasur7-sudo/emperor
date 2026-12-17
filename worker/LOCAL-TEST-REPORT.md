# تقرير الاختبار المحلي (Harness)

تاريخ التشغيل: 2026-12-11T14:45:16Z

**ما يثبته هذا التقرير:** منطق الـ Worker نفسه (التحقق من التوكن، الصلاحيات، النطاق، الرفع، التحقق من SHA-256، التراجع عند الفشل، CORS، الحذف المرفوض). **ما لا يثبته:** سلوك Cloudflare R2 الحقيقي، وFirebase الحقيقي، وتوكنات حقيقية، وأندرويد. هذه كلها تحتاج التشغيل الحي.

```
ok 1 - identity: missing, malformed, forged, expired, revoked, disabled are rejected
ok 2 - authorization: missing user record, inactive, expired window, unknown role are forbidden
ok 3 - foreman: sees own building only; out-of-scope read is 403 and is audited
ok 4 - manager: reads everything (display and original), cannot upload
ok 5 - foreman without photos permission cannot upload, even in own building
ok 6 - engineer: reads original and display; bytes equal what was stored
ok 7 - legacy compressed photo: no original is served
ok 8 - guessing and traversal: unknown id 404, traversal never reaches storage, no token 401
ok 9 - no record is created for a legacy base64 doc via view; legacy doc is untouched
ok 10 - methods: DELETE, PUT, PATCH are refused for every role
ok 11 - audit blocks view: if the audit write fails, the file is not served
ok 12 - upload: engineer stores original + display, verified, and the record matches
ok 13 - upload: foreman out of scope is refused and nothing is written
ok 14 - upload: oversize, wrong type, bad building, missing files are refused with no writes
ok 15 - upload: read-back mismatch deletes the new objects and writes no record
ok 16 - upload: Firestore write failure removes the R2 objects (no orphan files)
ok 17 - upload: R2 put failure writes no record
ok 18 - migration: engineer only; copies legacy, labels it, never edits old docs
ok 19 - migration: a failed record write leaves no R2 object behind
ok 20 - CORS: foreign origin gets no allow header; app origin gets its own
ok 21 - old data is untouched across the whole harness run
ok 22 - integrity: a record that points at another photo object is refused and audited
# tests 22
# pass 22
# fail 0
```
