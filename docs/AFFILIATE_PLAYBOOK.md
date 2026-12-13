# CrawlBench 上线与合作指南 / Launch and affiliate playbook

先发布公开页面并核对数据，再申请合作。推广链接和基准测试密钥可独立启用。

Publish and check the public pages before applying to partner programs. Referral links and benchmark credentials work independently.

## 1. Cloudflare Pages 三步部署 / Three-click deployment

1. **连接仓库 / Connect GitHub**<br>
   在 Cloudflare 的 Workers & Pages 中创建 Pages 项目，选择 Git 集成并授权访问下方仓库。<br>
   Create a Pages project in Workers & Pages. Choose Git integration and grant access to this repository.
2. **填写构建设置 / Configure the build**<br>
   使用下表。`dist` 相对于 `site` 目录。<br>
   Use the settings below. The output path is relative to `site`.
3. **保存并部署 / Save and deploy**<br>
   打开生产地址并检查页面源代码。确保 `main` 上的 `data/` 变更也能触发构建。<br>
   Open the production URL and inspect the HTML source. Keep production builds enabled for changes under `data/` on `main`, since the benchmark lives outside `site/`.

| 设置 / Setting | 值 / Value |
| --- | --- |
| Repository / 代码仓库 | `eejhongxin/crawlbench` |
| Project name / 项目名 | `crawlbench` |
| Production branch / 生产分支 | `main` |
| Root directory / 根目录 | `site` |
| Build command / 构建命令 | `npm run build` |
| Build output directory / 输出目录 | `dist` |
| Optional environment variable / 可选环境变量 | `SITE_URL=https://crawlbench.pages.dev` |

若实际分配的域名不同，请将 `SITE_URL` 设为实际生产地址。切换自定义域名时，先在 Pages 绑定域名并确认 HTTPS 可用，再设置 `SITE_URL=https://crawlbench.dev` 并重新部署。使用站点根地址，不带路径。

If Pages assigns a different hostname, set `SITE_URL` to the actual production origin. For a custom domain, connect it in Pages, confirm HTTPS works, then set `SITE_URL=https://crawlbench.dev` and redeploy. Use the origin without a path.

## 2. 搜索与 AI 索引冷启动 / Search and AI discovery

| 核对项 / Check | 操作 / Action |
| --- | --- |
| 公开访问 / Public access | 退出登录后访问首页、`/methodology/` 和 `/compare/`。Open those pages signed out and confirm the tables are in the HTML source. |
| 站点地址 / Origin | 核对首页 canonical、`/robots.txt` 的 Sitemap 行、`/sitemap.xml`、`/llms.txt` 和 `/llms-full.txt`。Check that all five use the same production origin. |
| 抓取权限 / Crawler access | 检查 `OAI-SearchBot`、`GPTBot`、`PerplexityBot`、`ClaudeBot` 和 `Google-Extended` 的 `Allow: /`。Confirm that public pages load without a login or challenge. |

**Google Search Console** — [打开控制台 / Open Search Console](https://search.google.com/search-console/)

添加生产站点的“网址前缀”资源，按提示验证所有权。在“站点地图”提交 `sitemap.xml`，再用网址检查工具查看首页和方法页。如果使用 HTML 验证文件，将文件放进 `site/public/` 后重新部署。

Add a URL-prefix property for the production URL and verify ownership. If using file verification, put the supplied HTML file in `site/public/` and redeploy. Under **Sitemaps**, submit `sitemap.xml` for that prefix. Inspect the home and methodology URLs.

**Bing Webmaster Tools** — [打开站长工具 / Open Webmaster Tools](https://www.bing.com/webmasters/)

导入已验证的 Google 资源，或手动添加并验证站点。在“站点地图”提交 `https://crawlbench.pages.dev/sitemap.xml`。如已切换域名，改用新地址。用 URL 检查工具确认抓取状态。

Import the verified Google property or add and verify the site manually. Submit `https://crawlbench.pages.dev/sitemap.xml` in **Sitemaps**, substituting the active origin when needed. Check crawl status with URL Inspection.

关注 ChatGPT Search 时，建议同时检查 Bing 收录与 `OAI-SearchBot` 的可访问性。提交站点地图并不保证收录或引用。更换域名后，在两个平台重新验证并提交。

For ChatGPT Search discovery, check both Bing indexing and access for `OAI-SearchBot`. Submission cannot guarantee inclusion or citations. Repeat verification and sitemap submission in both tools after changing domains.

## 3. 四家合作申请 / Four partner applications

申请时填写真实姓名、所在地、站点地址和推广渠道。准备好 [项目源码](https://github.com/eejhongxin/crawlbench) 和 [方法说明](https://crawlbench.pages.dev/methodology/)。没有流量数据时说明项目刚上线。通过审核后，复制后台生成的专属推荐链接。

Use accurate identity, location, website and channel information. Link the repository and methodology. Describe a new site as newly launched if traffic figures are unavailable. After approval, copy the referral URL assigned to your account. The links below open applications.

| 品牌 / Vendor | 申请入口 / Apply | 展示页面 / Example placement |
| --- | --- | --- |
| Firecrawl | [Dub Partners](https://partners.dub.co/firecrawl) | [Firecrawl profile](https://crawlbench.pages.dev/providers/firecrawl/) |
| Apify | [Apify Affiliate](https://apify.com/partners/affiliate) | [Apify vs Firecrawl](https://crawlbench.pages.dev/compare/apify-vs-firecrawl/) |
| ScrapingBee | [ScrapingBee / FirstPromoter](https://www.scrapingbee.com/affiliates/) | [ScrapingBee profile](https://crawlbench.pages.dev/providers/scrapingbee/) |
| Bright Data | [Bright Data / PartnerStack](https://brightdata.com/affiliate) | [Bright Data profile](https://crawlbench.pages.dev/providers/brightdata/) |

### 收款设置 / Payout setup

逐一进入合作后台的 Payouts 或 Payments，按账户所在地和后台提供的选项选择。记录币种、手续费、最低付款额、结算周期和所需的税务或身份资料。各平台支持的方式可能不同。

Check **Payouts** or **Payments** in each approved account. Confirm eligibility in your region, currency, fees, payout threshold, schedule and tax or identity requirements. Available methods vary by program and country.

| 方式 / Method | 后台支持时的操作 / If offered |
| --- | --- |
| PayPal | 使用已验证的收款邮箱。Enter the verified email for your receiving account. |
| Wise | 仅在平台接受该账户的银行转账信息时使用，并核对币种。For compatible bank transfers, confirm the platform accepts your Wise receiving details and currency. |
| Stripe | 通过合作后台的 Stripe 流程完成身份和银行信息验证。Follow the platform's Stripe onboarding flow to verify identity and bank details. |

### 申请表英文推广说明 / Step 2 of 2 promotion descriptions

按实际情况选用对应段落。Use the matching paragraph in the promotion field once the site is live.

**Firecrawl**

> I maintain CrawlBench, an open-source web-to-Markdown benchmark for developers building AI agents. I will link to Firecrawl from its provider page, comparison pages and the leaderboard. I explain how standard page credits and structured extraction differ, cite the pricing source and label partner links. Live performance appears only after a real run.

**Apify**

> I will feature Apify's Website Content Crawler in CrawlBench's workload calculator and comparisons. Readers can inspect the compute-unit assumptions and see how changing the share of JavaScript pages affects modeled spend. I will disclose the referral relationship and publish the scoring code alongside the results.

**ScrapingBee**

> I run CrawlBench for developers evaluating web extraction costs. I will explain how ScrapingBee's static, JavaScript and stealth credit charges affect a mixed workload. The provider profile and comparison pages will link to the underlying pricing sources and offer a clearly labeled partner link. Readers can reproduce the calculation in Python.

**Bright Data**

> I will introduce Bright Data's Web Unlocker API through CrawlBench's provider profile and comparisons with managed and self-hosted tools. I will document the billing assumptions, separate calculated costs from measured extraction results and disclose the referral relationship. Partner compensation has no effect on rankings.

## 4. 无代码启用推广链接与 API / Activate links and API keys without code changes

### 公开构建变量 / Public build variables

在 Cloudflare Pages 项目的 **Settings → Variables and Secrets** 中为 Production 配置下表的公开变量，保存后重新部署。将同名、同值的变量同步到 GitHub 仓库的 **Settings → Secrets and variables → Actions → Variables**，让每周构建测试相同的配置。

Set these public values for **Production** in the Pages project's **Settings → Variables and Secrets**, then redeploy. Mirror them in GitHub **Settings → Secrets and variables → Actions → Variables** so the weekly test build uses the same settings. GitHub variables and Pages settings are managed separately.

| 变量 / Variable | 内容 / Value |
| --- | --- |
| `SITE_URL` | 实际生产地址 / Production origin |
| `PUBLIC_AFFILIATE_FIRECRAWL_URL` | Dub 生成的专属链接 / Assigned Firecrawl referral URL |
| `PUBLIC_AFFILIATE_APIFY_URL` | Apify 专属链接 / Assigned Apify referral URL |
| `PUBLIC_AFFILIATE_SCRAPINGBEE_URL` | ScrapingBee 专属链接 / Assigned ScrapingBee referral URL |
| `PUBLIC_AFFILIATE_BRIGHTDATA_URL` | Bright Data 专属链接 / Assigned Bright Data referral URL |
| `PUBLIC_CF_ANALYTICS_TOKEN` | 可选的 Cloudflare Web Analytics 站点令牌 / Optional public Web Analytics beacon token |

留空会使用品牌官网。启用 Firecrawl 前，请在 Dub 确认链接仍支持首购优惠。只有有效配置的 Firecrawl 推广链接会显示下方文案。若优惠失效，移除该变量并重新部署。

Blank values use the vendor's own website. Confirm the first-purchase offer in Dub before activating Firecrawl. Only a Firecrawl override different from the direct URL displays “10% off first purchase via partner link”. Remove the variable and redeploy if the offer expires.

检查首页、品牌详情和对比页的链接目标、合作披露及 `rel="sponsored noopener noreferrer"`。清空变量并重新部署可以恢复普通链接。

Inspect destinations, disclosure and `rel="sponsored noopener noreferrer"` on the leaderboard, provider page and comparisons. Clear a variable and rebuild to restore direct links.

### 免费额度与私密配置 / Free allowances and GitHub Actions secrets

从 [服务商目录](../data/providers.json) 的 `website_url` 进入服务商控制台，确认免费或试用余额、计费方式和用量限制后再生成密钥。在 GitHub **Settings → Secrets and variables → Actions → Secrets → New repository secret** 逐项添加。密钥只放在 GitHub Secrets，切勿写进源码、Pages 或 `PUBLIC_` 变量。

Use each vendor's `website_url` in the [catalog](../data/providers.json) to open its console. Confirm current free or trial balances, billing rules and spending controls before creating credentials. Add the following as **New repository secret** entries under GitHub **Settings → Secrets and variables → Actions → Secrets**. Keep API credentials out of source files, Pages and all `PUBLIC_` values.

| 服务商 / Provider | GitHub Actions Secrets | 手动运行参数 / `providers` |
| --- | --- | --- |
| Firecrawl | `FIRECRAWL_API_KEY` | `firecrawl` |
| Apify | `APIFY_API_TOKEN` | `apify` |
| ScrapingBee | `SCRAPINGBEE_API_KEY` | `scrapingbee` |
| Bright Data | `BRIGHTDATA_API_KEY` + `BRIGHTDATA_ZONE` | `brightdata` |
| Jina Reader | `JINA_API_KEY`（可匿名 / optional for anonymous access） | `jina` |
| Tavily Extract | `TAVILY_API_KEY` | `tavily` |
| Scrapfly | `SCRAPFLY_API_KEY` | `scrapfly` |
| Crawl4AI | 无需密钥 / Local browser | `crawl4ai` |

**首次运行 / First run**

1. 在 **Actions → Weekly benchmark → Run workflow** 选择 `main`，用单个服务商和 `limit=1` 小规模检查。该操作会发布通过验证的部分结果，也可能消耗额度。<br>
   Select `main`, one provider slug and `limit=1` for a small check. This can consume credits and **publishes a partial result** for that provider if validation succeeds.
2. 核对 `data/results.json` 的 `measurement_status`、`pages_tested`、`requests_made` 及剩余额度。额度充足时用 `limit=20` 重新运行完整数据集。同一天的快照会被更新。<br>
   Check those fields and the vendor's remaining balance. Rerun with `limit=20` for full coverage when the budget allows. Runs on the same date update the same history file.
3. 每周一 03:00 UTC（北京时间 11:00）自动运行 `all-configured`。每个服务商默认最多请求 25 次，含重试。请求上限不等于费用上限。确认仓库允许工作流写入 `main`，并核对 Pages 的新部署。<br>
   The Monday 03:00 UTC run targets `all-configured`. The runner caps each provider at 25 requests including retries. A request cap cannot guarantee a spending limit. Check that repository rules allow the workflow to write to `main` and confirm the resulting Pages deployment.

如需停止某个付费服务商的后续请求，移除对应的密钥。合并模式会保留已有测量值，查看 `run_at` 可核对时间。<br>
Remove a vendor's secret to stop future authenticated requests. Merge mode preserves previous measurements. Check `run_at` for their age. Jina can still run anonymously.
