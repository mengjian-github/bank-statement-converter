# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-23 · 线上版本替换已获同意，该选择仅适用于此次部署，上线结果需在「进度」中查看。 — owner's words: "已同意替换卡片所指的线上版本。这个选择只适用于该次部署，上线结果请看「进度」。" — examples, not rules: 替换卡片所指的线上版本; 该次部署; 进度 — why: 这是一次针对本次部署的明确批准与范围限定，不是对站点的长期要求。 (from owner)
- 2026-12-20 · Keep the site's pricing, plans, entitlements, login, events and recent content exactly as they are; this round only fixes the confirmed converter defects and ships by the normal automatic policy. — owner's words: "不要改接口、价格、Plus 月年 500、Studio 月年 1500、免费和已购权益、事件、登录或近期内容。" — examples, not rules: Plus 月年 500; Studio 月年 1500; 按正常自动策略发布 — why: The operator set the scope of this round explicitly so fixes do not disturb the business model or existing behavior. (from owner)
- 2026-12-20 · Free users keep the local CSV and Excel exports, while QBO and OFX stay paid formats: the page tells free users clearly these two are paid benefits and re-checks entitlement before generating those files. — owner's words: "清楚告知免费用户这两种格式属于原付费权益。点击这两种导出时复核当前权限，校验未通过不生成文件，不影响本机免费 CSV、Excel。" — examples, not rules: QBO、OFX; CSV、Excel — why: The operator fixed which formats are free and which require an entitlement check before the file is produced. (from owner)
- 2026-12-18 · 仅修复已复核的日期顺序、当前套餐读取和窄屏编码栏问题；保持 Excel 和 CSV、价格、付费权益、用量计数、现有访问授权、服务端及数据不变。使用所附组件，保留人工验收，且不得自动上线。 — owner's words: "沿现有账单转换工具只修已复核的日期顺序、当前套餐读取及窄屏编码栏。使用所附组件。Excel 和 CSV 保持不变。所有价格、付费权益、用量计数、现有访问授权、服务端及数据不变。尚有独立的账户信息来源待站主选择，不新增采集或存储，保留人工验收，不能自动上线。" — examples, not rules: 日期顺序; 当前套餐读取; 窄屏编码栏; Excel 和 CSV — why: 这是对 Bank Statement Converter 本轮改动范围、必须保留的现状及验收上线方式的明确决定；账户信息来源仍待站主选择，且不得新增采集或存储。 (from owner)
- 2026-12-10 · 上传银行或信用卡对账单 PDF，导出 Excel（XLSX）、CSV 和 QBO/OFX；能读文字的 PDF 在浏览器里解析且流水不出浏览器，每份结果核对期初加交易是否等于期末，对不上就提示并交模型兜底，扫描件识别为付费。 — owner's words: "工具：上传银行或信用卡对账单 PDF，导出 Excel(XLSX)、CSV、QBO/OFX。能读文字的 PDF 在浏览器里解析，流水不出浏览器（主打隐私）。每份结果做余额核对：期初 + 交易 = 期末，核不上就提示并交给模型兜底；扫描件走识别（付费）。" — why: 这是站长已定的工具能力、隐私和核对方式，后面不能改成默认上云或去掉余额核对。 (from owner)
- 2026-12-10 · 免费不用注册，每天 3 页且转完的页完整给出；在「转换全部 N 页」时出付费卡：入门 $9 一次性 150 页、12 个月有效（含批量、扫描件、QBO/OFX），订阅 $15/月 500 页、$29/月 1500 页、年付约七折，并对比 DocuClipper 60 页 $29；不做假倒计时，不编评价。 — owner's words: "收费：免费不用注册，每天 3 页，转完的页完整给出；在「转换全部 N 页」这一刻出一张卡：入门 $9 一次性 150 页、12 个月有效（含批量、扫描件、QBO/OFX 导出）；第二行订阅 $15/月 500 页、$29/月 1500 页，年付约 7 折。对比 DocuClipper 60 页 $29。不做假倒计时，不编评价。" — why: 站长已定收费、付费出现的时刻和诚实边界，后面不能改价或编造倒计时和评价。 (from owner)
- 2026-12-10 · 目标用户是记账员、小企业主和要报税的自由职业者。 — owner's words: "目标用户：记账员、小企业主、自由职业者报税。" — why: 站长已定受众，后面的文案和取舍要服务这三类人，不能改成面向普通个人用户。 (from owner)

## Never do
- 2026-12-24 · Never put a SHIPSITE_EVENT_VERSION literal in wrangler.toml again: the Worker stamps event rows from the <meta name="shipsite-version"> of the page it serves at that path (or keeps the kit's well-formed claim), so a stal — why: 2026-12-24 repair: the tree hardcoded ver_a2da8a1b-680, so handleEvents compared every browser claim with it and preview rows carried that stale id instead of the served build; server funnel rows use only the bound env value, never a page lookup or visitor inp (from run_ac2c90d9-cc8)

## Product decisions
- 2026-12-11 · Selling is on: Stripe catalog matches the contract (Pack $19 once, Plus $15/mo $150/yr, Studio $29/mo $290/yr), Plus first-month-$9 intro is a real first-time-restricted promotion code (FIRSTMONTH9, coupon $6 off repeati — why: Turns sign-in and payments on for the owner; later runs must not recreate the catalog, coupons or webhook, and must reuse the same price ids/secrets. (from run_52c02144-603)
- 2026-12-10 · Pricing (contract) supersedes the older $9/150-page owner line: Free $0; 200-page pack $19 once; Plus $15/month (first month $9), $150/year; Studio $29/month, $290/year. Paid cards show "Coming soon" while the site launc — why: Pricing contract in .shipsite/plan/pricing.md lists exactly these; the page sold $126/$244 yearly tiers the contract has, and the build check's pricing_off_contract failed on it. (from run_08ff48b6-f7b)

## Open issues
- 2026-12-24 · 2026-12-24 08:47 UTC 付费墙三时刻核验（c3）第 16 次重试仍遇 cloud_browser_held：browse 与 candidate_browser 均无法打开（candidate_browser 报 browser_private_candidate_required）。文本级替代核对有效：首页与 /pricing 均 200，checkout 直链存在，Plus 入门价 $9 首月线上可见；paywal — why: 避免后续窗口重复用尽尝试额度；云浏览器恢复后按 c3+c5 一次性完成实测 (from dijiang:turn_acc108db2aa5457b8eaf)
- 2026-12-24 · 2026-12-24 00:52 UTC c3 重试：browse 仍 cloud_browser_held；scorecard 已记录文本级核对与未验证边界；跟进槽已满（6 个既有跟进会自动顺延重试），勿再新增跟进。浏览器恢复后一次完成 1440/390 三时刻核验并标 c3/c5 完成。 — why: 避免重复浏览器尝试、重复排期与重复 scorecard 刷屏；保留浏览器恢复后的唯一待办。 (from dijiang:turn_94ba8704302942a8960d)
- 2026-12-23 · 付费墙三时刻核验（c3）第 10 次重试（2026-12-23 19:52 UTC）仍无法完成：browse 报云浏览器被占用（cloud_browser_held），候选预览同样无法打开。文本级替代核对：正式站首页 HTTP 200 正常，checkout 直达链接 /api/pay/checkout?plan=plus 已确认存在于工具组件与定价页配置；但 paywall_shown 事件只在说明注释中提及，未见站内显式上报实现，交 — why: 结账流失（转化检查第 7 步）修复依赖该核验；记录证据边界，避免重复尝试。 (from dijiang:turn_266ce587a22d4188baa4)
- 2026-12-13 · QA keeps finding: commerce:site-payment-unwired:pack-200:/pricing/ — the pricing page sells the "pack-200" plan but has no checkout link for it: give that plan's call to action <a href="/api/pay/checkout?plan=pack-200" d — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_9112d4c6-606-infra-qa)
- 2026-12-11 · Plus "first month $9" intro is copy-only: worker.mjs checkout has no coupon/promotion-code logic; a first-time-restricted Stripe coupon ($6 off first month, promotion code, metadata shipsite_intro) must be created and ap — why: grep of worker.mjs for promo/coupon/intro returns nothing; the pricing contract requires the intro made the platform's own way, first-time buyers only. (from run_89c8c341-274)

## Lessons
- 2026-12-11 · grep on built dist/*.html counts each visible string twice (Next.js App Router embeds the RSC flight payload in the HTML): check duplicates against the rendered DOM (id counts, grep -o context pairs), not raw grep counts (from run_c3f301a8-d9c)
- 2026-12-11 · content/*.json body copy uses small markdown (**bold**, [text](/url)); it renders only where a component routes it through components/native/inline.tsx — any new section that renders a body string directly shows raw aste — why: Post-launch finding: homepage section leads passed section.body straight to the DOM, showing **Update > Link bank > Upload from file** etc. as literal asterisks; fixed by rendering leads via <Inline>. (from run_7c7f5d77-c32)
