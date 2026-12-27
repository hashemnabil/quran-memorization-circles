# تقرير ترحيل Backend إلى Cloudflare

فرع العمل هو `codex/cloudflare-backend-migration`، ونقطة البداية هي `bb4d2d2a` من `origin/main`.

## الحالة

تم إعداد Worker أولي بـHono، مع فحص اتصال D1 في `GET /api/health` وتقييد CORS لنطاقي الواجهة. يحتوي مجلد `cloudflare-api` على مخطط D1 مشتق من Prisma، وربط R2، وأدوات تحضير النسخ والاستيراد. تسجل خريطة الترحيل عقود HTTP القائمة والملفات التي يلزم الرجوع إليها عند تنفيذ كل مسار.

جميع المسارات عدا الصحة ما زالت قيد النقل. يشمل ذلك تسجيل الدخول والجلسات والصلاحيات، المستخدمين ولوحة الإدارة، الطلاب والحلقات والحضور، الدورات والاختبارات والشهادات، الأخبار والأنشطة والوسائط، التبرعات والقبول، الإشعارات وFirebase وSMS، المحادثة والمزامنة والنقل والتقارير. ربط R2 في الإعدادات متاح للـWorker، وتظل طبقة رفع الملفات والروابط الخاصة وقراءة Cloudinary القديمة قيد التنفيذ. تظل Durable Objects والمهام الخلفية وتحديث عميل realtime قيد التنفيذ أيضًا.

## الإعداد المحلي

من مجلد `cloudflare-api` شغّل:

```powershell
npm ci --legacy-peer-deps
npm run typecheck
npm test
npm run build
npm run migrate:d1
npm run seed:d1
npm run dev:cloudflare
```

## نقل البيانات

استخدم `scripts/backup-neon.ps1` مع `NEON_READONLY_URL` واتصال Neon مباشر بصلاحية قراءة. يتطلب السكربت أدوات PostgreSQL على Windows ويحفظ النسخة خارج مجلد Git. يسجل بصمة SHA-256 بعد فحص فهرس الأرشيف وفك قراءته. استعد الأرشيف في PostgreSQL معزول وتحقق من الاستعادة قبل تشغيل `scripts/prepare-import.py` باستخدام `RESTORED_POSTGRES_URL`. يتطلب التحضير Python 3 و`psql` ويولد SQL حساسًا خارج Git بعد التحقق من قيود SQLite وأعداد الصفوف.

شغّل `npx wrangler d1 execute DB --local --file <import.sql>` على D1 محلي جديد بعد تطبيق الترحيلات، ثم قارن أعداد السجلات واختبر العلاقات والقراءة والكتابة. راجع حدود حجم الاستيراد في D1 قبل استعمال الأداة على نسخة بيانات كاملة. يتعين على المستودعات تنفيذ توليد المعرّفات وقيم `updatedAt` وتسلسلات PostgreSQL غير التابعة لمفتاح أساسي. حُفظت القيم العشرية كنص لتجنب فقدان الدقة، وتتطلب حساباتها تطبيقًا يدعم الدقة العشرية. تُخزن المصفوفات وJSON كنص JSON.

## تجهيز Staging في Cloudflare

1. من Workers & Pages أنشئ D1 مخصصًا لـstaging باسم `quran-api-staging`، ثم ضع UUID المورد في إعداد `DB` في `wrangler.toml`.
2. أنشئ حاوية R2 خاصة باسم `quran-api-staging-storage` واربطها باسم `SCHOOL_STORAGE`. فعّل نطاق `workers.dev` للحساب.
3. عند اكتمال الاختبارات، طبّق ترحيلات D1 على مورد staging المحدد، ثم نفّذ `npm run deploy:cloudflare` وافحص المسارات الثلاثة على العنوان الناتج.
4. بعد تنفيذ المصادقة أضف `JWT_ACCESS_SECRET` كـRuntime Secret، واضبط إعدادات مدد الجلسات وقيم تكاملات Firebase وSMS وفق الوحدات بعد نقلها.
5. بعد اجتياز قبول staging، اربط النطاق الإنتاجي من Settings → Domains & Routes على Worker الإنتاج، واضبط `VITE_API_URL=https://api.quranschoolps.com/api` و`VITE_SOCKET_URL=wss://api.quranschoolps.com` عند نشر الواجهة المتوافقة. احتفظ بـRender 7 أيام من تاريخ التحويل، واحتفظ بخطة رجوع تراعي الكتابات التي حدثت في D1.

[أوامر D1 في Wrangler](https://developers.cloudflare.com/workers/wrangler/commands/d1/) · [إعدادات Wrangler](https://developers.cloudflare.com/workers/wrangler/configuration/)

## نتائج التحقق

| الاختبار | النتيجة |
| --- | --- |
| صحة Worker مع استجابة D1 ثم خطأ D1 محاكى | نجح الاختباران |
| طلبات CORS من النطاقين المعتمدين ونطاق خارجي | نجحت الاختبارات الثلاثة |
| ترحيلات SQLite وإعادة تشغيل بيانات الاختبار وفحص المفاتيح الخارجية | نجح |
| TypeScript وفحص بناء Wrangler باستخدام dry-run | نجحا |
| ترحيلات D1 وseed باستخدام Wrangler محليًا | تعذّر إكمال الاختبار أثناء تثبيت workerd بخطأ spawn EBUSY. اجتازت أوامر SQL اختبار SQLite |
| نسخة Neon واستعادتها واستيرادها | لم تُنفّذ. أدوات PostgreSQL وPython غير متاحة في بيئة العمل |
| Staging على workers.dev | لم يُنشر. Wrangler غير مصادق عليه، ومعرّف D1 للحساب غير موفّر في الإعداد الحالي |
| تسجيل الدخول، التجديد، /api/users/me، صلاحيات الأدوار، وبقية اختبارات الوحدات | معلّقة حتى تنفيذ المسارات المعنية |
| GitHub Pull Request | تعذّر التحقق من صلاحية الدفع عبر Git بسبب عدم توفر بيانات اعتماد تفاعلية في الجلسة |
