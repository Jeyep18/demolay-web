# Chapter Administration: Staff Guide

Naga City Chapter No. 120 · International Order of DeMolay

For editors and owners · Updated 17 October 2026

This guide describes the current admin interface. The website is still in protected staging. Automated publishing and offsite backups have not yet been activated and verified. Do not use production records for practice or assume that clicking Publish has made a change public.

## Quick start

1. Open [Chapter administration](https://naga-demolay-web.naga-demolay-120-b0d24c.workers.dev/admin).
2. Choose **Continue with Google**, using the exact email invited by the owner.
3. Set up your own authenticator if prompted, then enter its current six-digit code and choose **Verify code**.
4. Open the section you need from the sidebar. On a phone, use **Open navigation**.
5. Save your draft, preview it, and submit it for owner approval.
6. Choose **Sign out** when finished, especially on a shared computer.

## 1. Your account and permissions

| Role   | What you can do                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editor | Prepare and edit drafts, upload images, preview saved content, and submit content for approval. Prepare financial report drafts for owner review. |
| Owner  | All editor tasks, plus publish or archive content, approve financial reports, manage staff, publish policies, and view backup/update status.      |

An editor will not see owner-only controls. Being invited does not give access to the chapter's Google Drive, GitHub, Cloudflare or Supabase dashboards.

**First sign-in:** choose **Set up authenticator**, scan the QR code with an authenticator app, and submit the current code. Keep the QR code and setup key private. Each staff member uses their own Google account and authenticator.

**Later sign-ins:** enter the code from that same authenticator. For owner actions, use **Verify authenticator** near the top of the workspace shortly before publishing or changing staff. Sensitive actions require verification within the last five minutes.

If you lose your authenticator, contact the owner through an established channel. There is no public reset page. Do not share another person's account or ask them to send you their code.

## 2. Find the right section

| Section               | Use it for                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| Overview              | A reminder of the editing and approval workflow.                                               |
| Events                | Announcements and reports about chapter activities.                                            |
| Articles              | Journal articles and written updates.                                                          |
| History & officers    | Timeline entries and officer profiles. Choose the appropriate content type within the section. |
| Finances              | Complete reports for a reporting term, including budgets, income and expenses.                 |
| Media                 | Uploading images and viewing the private image library.                                        |
| Chapter settings      | Editable text for the home, chapter, contact and history-introduction pages.                   |
| Staff — owner only    | Invite staff, change roles or suspend access.                                                  |
| Policies — owner only | Prepare and publish privacy, cookies and terms pages.                                          |
| Backups — owner only  | Recorded backup results and website rebuild status.                                            |

Use **Search** in a content list to find a record, then **Open** to edit it. **Previous** and **Next** move between result pages. An empty list means there are no matching records; it is not a malfunction.

## 3. Create an event or article

1. Open **Events** or **Articles**, then choose its **Create** button.
2. Enter the **Title** and **URL slug**. A slug is the final part of the public address: `chapter-service-day` would appear after `/events/` or `/articles/`. Use lowercase words separated by hyphens. Choose it carefully and avoid changing an established address without discussing existing links with the owner.
3. Complete the labelled fields. Events include the date, time, venue, reporting term, host, project lead, summary and event state. Articles include the publication date, article category and excerpt.
4. Add the main text. Separate paragraphs with a blank line where the form requests paragraphs. For a longer story, use **Add story section** and fill in its heading, anchor and paragraphs. An anchor is a short section label such as `what-happened`; keep each one distinct within the story. Use plain text, without HTML, scripts or pasted embed code.
5. Choose uploaded images and arrange them. The first selected image is the cover. **Move earlier** and **Move later** change their order; **Remove selection** detaches an image from this draft.
6. Choose **Save draft** and wait for the confirmation.
7. Choose **Preview saved draft** and review the text, image order, dates and spelling.
8. Choose **Submit for approval**, then tell the owner which record is ready. Submission records the status; do not assume it sends an email notification.

Only the saved version appears in the preview. If you make another change, save and preview again before submitting. A draft is not automatically saved as you type.

An event's state describes what actually happened. A date passing does not automatically turn an event into a completed activity.

## 4. Owner review and publication

1. Open the submitted record and inspect its saved preview.
2. Check the facts, names, consent, image rights and related reporting term.
3. Choose **Verify authenticator** and verify again if needed.
4. Enter a meaningful **Publication / archive reason**, such as “Reviewed event details and approved photographs.”
5. Choose **Approve and publish**.
6. In **Backups → Website updates**, check whether the update is waiting, failed or **Live**. After a successful rebuild, open the public page and confirm the result.

**Approval and a live website update are separate steps.** The published data must be rebuilt and deployed before public pages change. While publishing automation is not active, approved changes will remain pending. Once configured, the workflow is intended to check hourly and can be run manually by the technical operator; timing is not guaranteed.

| Status or message                    | Meaning                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| Draft                                | Saved privately for editing.                                                        |
| Submitted                            | Waiting for owner review.                                                           |
| Published / approved for publication | The owner approved this revision; the website may still be waiting for a rebuild.   |
| Waiting for website rebuild          | The public update has not completed.                                                |
| Live                                 | A successful deployment was recorded.                                               |
| Rebuild failed                       | Contact the owner or technical operator to investigate and retry.                   |
| Archived                             | Withdrawn from current publication; public pages change after a successful rebuild. |

## 5. Edit or withdraw existing content

Open the existing record, make changes, and repeat **Save draft → Preview saved draft → Submit for approval → owner approval**. The previous published version remains live while its replacement is being prepared.

An owner can withdraw a record by entering a reason, selecting **Archive**, and confirming. This retains its history. If image removal fails, use **Retry public image cleanup**. Images still used by other published records remain available. Copies already downloaded by visitors cannot be recalled.

If you see an editing conflict, another saved revision has changed since you opened the record. Copy your unsaved text somewhere private, reopen the latest record, and reconcile the changes with the other editor. Do not repeatedly submit an outdated version.

## 6. Upload and use photographs

1. Open **Media** and choose an **Image file**.
2. Use JPEG, PNG or WebP, up to **5 MiB** and **20 megapixels**. If a large or unusual image is rejected, export a smaller normal JPEG/WebP and retry. SVG, HTML and executable files are not accepted.
3. Enter **Alternative text**: briefly explain what the image shows to someone who cannot see it. Example: “Chapter members arranging books at a community reading activity.”
4. Add a **Caption** if a visible explanation is useful.
5. Confirm the chapter has permission to publish the image, including any required consent.
6. Choose **Upload privately** and wait for confirmation.
7. Return to your draft and select the image there.

Uploading does not publish a photograph. Originals and pending images remain private; approved display copies become public through the content publication process. To replace a photograph, upload a new image, replace the draft's selection, and submit the revised content for approval. The library currently displays uploaded images; do not expect a general delete or image-metadata editing screen.

## 7. History, officers, settings and policies

**History:** add the year or period, timeline label, short introduction and supporting text. Use verified dates and facts.

**Officers:** enter the officer's name, term, related event address, summary and reflection. A term looks like `2026-A` or `2026-B`. The related event address is its slug only, such as `officer-installation`, rather than the full website URL. Use the same term and event identifiers as the linked records.

**Chapter settings:** select the intended page from **URL slug**: `home`, `chapter`, `contact` or `history-intro`. Edit an existing record for that page when one exists. This edits supported text content; it is not a general page-layout designer.

**Policies:** owners select `privacy`, `cookies` or `terms`. Review notices with the chapter's responsible person before publishing. Publishing follows the same saved-draft, preview, submission and owner-approval process as other content.

## 8. Prepare a financial report

Financial reports use a different review screen from articles and events.

1. Open **Finances** and choose **Create term report**, or open an existing report.
2. Enter the **Term ID**, **Year**, **Term half** and **Opening balance (₱)**. Confirm the opening balance agrees with the previous term's approved closing balance.
3. Enter proposed sponsorship and fundraising figures as plans, separate from money actually received.
4. Use **Add project**, **Add income** and **Add expense** to record the actual information. Remove a draft row only when it should no longer be part of the report, then save.
5. Choose **Save report draft**, then **Preview saved report**. An editor should tell the owner the saved report is ready; this screen has no separate Submit for approval button.
6. The owner checks the full report, verifies their authenticator, enters a **Publication reason**, and chooses **Approve and publish report**.
7. Check the website rebuild result before treating the public report as updated.

Enter pesos with up to two decimal places and **without commas**: use `1250.50`, not `1,250.50`. The system stores exact centavos automatically.

| Field                  | Plain-language explanation                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Term ID                | The reporting period label, such as `2026-A`. Use the same label throughout that report and its events.                       |
| Project ID             | A unique label connecting a project's budget and expenses, such as `reading-project`.                                         |
| Related event slug     | The final address segment of the event describing that activity.                                                              |
| Income ID / Expense ID | A distinct label for each entry, such as `donation-001` or `books-001`. Keep it stable when correcting an existing entry.     |
| Proposed budget        | The planned spending amount. Leave an optional unknown budget blank; enter zero only when the approved budget really is zero. |
| Income                 | Money actually received, with the appropriate source and date.                                                                |
| Expense                | Money actually spent, assigned to the matching Project ID.                                                                    |

Opening balance + actual income − actual expenses = closing balance. Planned budgets and expected income are not actual transactions. Check every identifier carefully; using a different spelling can break the link between records.

Corrections require owner review and a clear reason. If a correction affects a later term's opening balance, stop and ask the owner/technical operator to reconcile the linked reports. There is no screen for automatically correcting several linked terms together.

## 9. Manage staff — owners only

1. Open **Staff**.
2. Enter the person's exact **Google account email**.
3. Choose **Editor** for content preparation, or **Owner** only when they should also publish and control staff access.
4. Keep **Active** enabled and choose **Save staff access**. Verify your authenticator first if required.
5. Send the person the admin link yourself. They sign in with their own account and enroll their own authenticator. Do not assume saving an invitation emails them automatically.

To update access, choose **Edit** beside their email, adjust the role or **Active** setting, and save. Turning off **Active** suspends CMS access, including with an existing sign-in token. The final active owner cannot be removed through this screen.

## 10. Check backups — owners only

Open **Backups** and choose **Refresh status**. This page shows recorded results; it does not run a backup or restore the website.

A missing success record, failed run or a backup older than **30 hours** needs attention from the technical operator. Do not assume data is protected because a backup screen exists. Once configured, the intended schedule is approximately **3:17 AM, Philippine time**, with 30 days of retained recovery points. A successful backup still needs a tested restoration procedure.

At the time of this guide, live offsite backup authorization, scheduling and restoration remain release gates.

## 11. Common problems

| Problem                                 | What to do                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google sign-in is refused               | Check you selected the exact invited email. Ask the owner to confirm your record is Active.                                                                        |
| Authenticator code fails                | Use a fresh code for this chapter account. Check your phone's automatic date/time setting and retry. Never send the code in chat.                                  |
| A publish or staff action is refused    | Owners should use Verify authenticator and retry within five minutes. Editors need an owner to perform these actions.                                              |
| Save or submit button is disabled       | Complete required fields, wait for an operation to finish, save changes, and preview the saved version where required.                                             |
| A field shows an error                  | Correct the indicated value and retry. Do not replace a real value with invented information just to pass validation.                                              |
| Session expired                         | Copy unsaved text privately before signing in again. Sessions have a 30-minute inactivity limit and an eight-hour maximum lifetime.                                |
| Upload fails                            | Check the file type, size, dimensions, alternative text and rights confirmation. Retry with a smaller exported image; repeated attempts may hit a temporary limit. |
| Saved changes do not appear publicly    | Check whether the record was submitted, approved and successfully rebuilt. Saving alone does not publish.                                                          |
| Service unavailable or repeated failure | Keep a private copy of unsaved work. Tell the owner which screen, action, message and time were involved. Share no passwords, setup keys or codes.                 |

## Before you finish

- Check the saved confirmation before leaving a form.
- Review names, dates, amounts, image descriptions and publication rights.
- Keep private notes and sensitive personal information out of publishable text fields.
- Confirm public updates after a successful rebuild.
- Sign out when you finish.

This guide was checked against the implemented screens and button labels. It is not evidence that every hosted workflow, scheduled backup or release gate has been completed.
