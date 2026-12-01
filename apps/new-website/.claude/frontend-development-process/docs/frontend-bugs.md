# Frontend bugs

A working list of frontend bugs that turn up often enough, on real screens, to be worth writing down once. Entries are grouped by what a person actually sees going wrong — a tooltip, a dropdown, a table, a confirmation — not by any technical cause underneath it. Written in plain language for anyone testing or reviewing a screen, not only for developers.

## Tooltips and truncated text

**Some products do not allow truncated text anywhere, ever.** A confirmed real requirement on at least one product: no label, button or filter value may be clipped with three dots under any circumstance — every value must render in full, by wrapping, resizing or changing the layout instead of hiding characters. Check which policy a product actually wants before clipping anything; the rest of this section only applies once truncate-with-tooltip is confirmed as the wanted approach.

**A tooltip that repeats text you can already read is just noise.** Attaching a tooltip to every cell means most of them explain nothing. On a phone it is worse — the tooltip swallows a tap for no reason. Attach one only when the text is genuinely cut off.

**Cut-off text quietly loses its tooltip whenever the table redraws.** While a table re-renders, the old cells are briefly measured at a moment when they have no size on screen. An element with no size gives back the same numbers as text that fits perfectly, so every cut-off cell gets re-labelled "fits" and loses its tooltip. The three dots are still visible, so nothing looks broken. The fix is to ignore any measurement taken while the element has no size, and keep the last real one.

**Cut-off text loses its tooltip when the custom font finishes loading.** The text is measured while the fallback font is showing, where it happens to fit. The real font then loads, the text gets wider and is cut off — but nothing measures it again, so there is no tooltip behind the dots. Measure once more after fonts have finished loading.

**Text that fits exactly gets a tooltip it does not need.** Sub-pixel rounding makes text that fits look a hair too wide. Allow a single pixel of tolerance before deciding something is cut off.

**A tooltip's arrow points at the wrong column.** Aligning it to the left edge puts the arrow under the first few characters, which reads as pointing at the column next door. Centre it over the value it explains.

**A long value produces a tooltip wider than the phone showing it.** Tooltips do not wrap or cap themselves. Give them a maximum width and let the text wrap inside it.

**A whole paragraph inside a tooltip is unreadable.** Tooltips are for short values. For long or formatted content, cut the cell off and put a small view button beside it that opens the full text in a read-only panel.

**Text inside a row of items refuses to shrink, so it never shows the three dots.** An item in a flexible row will not shrink below its own content by default. Instead of truncating, it pushes the whole row wider. The item has to be told it is allowed to shrink.

## Dropdowns, date pickers and popups

**A dropdown stays floating on screen after the page has scrolled away from it.** Menus follow their button rather than closing, so a menu ends up hovering over content it has nothing to do with, or sitting where its button used to be. Every open popup should close the moment the page behind it scrolls.

**Scrolling a long dropdown list closes the dropdown.** The fix above fires on any scroll — including a scroll inside the menu itself. Reaching for the eleventh option closes the menu you were reading, which makes the control unusable for exactly the values that need scrolling to reach. Only close when the scroll happened outside the popup.

**Tooltips keep floating on scroll even after dropdowns have been fixed.** A dropdown closes when you click elsewhere, so making the page behave as if it were clicked closes it. A hover tooltip has no such behaviour — you never clicked it — so it sits through that and stays on screen. Tooltips need their own dismissal, based on the pointer leaving.

**A dropdown or date picker opened inside a dialog hangs off the edge of it.** The panel decides which way to open by looking at the whole browser window, not the dialog it sits in. Opened from a field near the bottom of a dialog, it sees plenty of window below and does not flip up — so half the calendar spills over the edge onto the dimmed page behind. Tell the panel to measure itself against the dialog instead.

**The dropdown is then clipped by the dialog's own scrolling area.** Attaching it to the scrolling part of the dialog is the obvious next step and is also wrong: the panel gets cut off at the edge of that area and drifts away from its field as the dialog scrolls. Attach it to the dialog's outer frame.

**A date panel with no room above or below just stays half off-screen.** It will flip to the other side, but if there is no room there either it stops trying and stays where it landed. After flipping, it also needs to slide back into view.

**Selecting text in a floating card selects the list behind it instead.** When a card sits inside the list it floats over, dragging past its edge runs straight into the content underneath — you end up copying the wrong thing entirely. Render the card outside that list.

**A tooltip on a table header lingers after the pointer has left.** Table header tooltips hold on longer than ordinary ones and end up covering the column they were explaining. Give them no leave delay.

## Filters, search and clear icons

**There is no cross icon to clear a filter.** Once a filter is set, the only way out is reloading the page. Every filter dropdown, search box and date field needs a clear icon. Required form fields do not — clearing one of those only puts the form into a state the user then has to repair.

**Clearing filters one at a time fires a separate request for each one.** Six active filters means six clicks and six reloads of the list. One "Clear all" alongside them.

**A filtered list looks empty for no visible reason.** When filters live in a collapsed panel or a drawer, the user sees an empty list and nothing telling them something is filtering it. Show how many filters are active on the control that opens the panel.

**Going to page two silently keeps you on page one.** Changing a filter should send you back to page one; changing the page should not. When both go through the same routine, "go to page two" sets the page and clears it in the same action — the page number highlights, and the list never changes. Keep the two actions separate.

**Refreshing the page loses every filter.** Filters held only in memory vanish on reload and cannot be shared. Keep them in the address bar so the view survives a refresh and can be sent to someone else.

**"No results" and "nothing here yet" are shown as the same screen.** They are different problems and need different ways out. One offers a way back — clear the filter. The other offers a way to start — create the first record.

**A slow search result overwrites a newer one.** Waiting for the user to stop typing does not prevent an earlier request arriving after a later one. The list ends up showing results for something the user has already typed past. Cancel or ignore anything that is no longer the current search.

## Tables and lists

**Nothing tells you the table has more columns to the right.** The browser will not reliably draw a horizontal scrollbar. In common setups it ignores custom scrollbar styling entirely, and that styling can even switch itself off — so a table two columns wider than its box shows no bar at all, with no error anywhere. Draw the scroll indicator yourself.

**The scroll indicator runs behind the frozen header.** The header does not scroll, so an indicator travelling past it points at rows that are not there. Start it below the header.

**The scroll indicator is the wrong size after changing page.** A page of three rows and a page of ten sit in the same box, so watching the box alone never notices the difference. Watch the content as well.

**Two scroll indicators collide in the corner.** Reserve space for the other one — but only when it is actually being drawn, or the remaining bar stops short of the edge for no visible reason.

**Deleting the last row on a page strands you on an empty page.** Page two has one row, you delete it, and the screen says "No records" while page one is full of them. Step back a page when the last row goes.

**An empty table still scrolls sideways on a phone.** A table holds its width from its column definitions even with nothing in it, so the "no records" message ends up cut off and pushed off centre. Do not render a table at all when there are no rows — show the empty message on its own. This also removes the pile of styling written to patch a table-shaped empty state.

**One click both opens the edit form and saves it.** A button inside a row also triggers the row's own click. Stop the click from reaching the row.

**Columns are the right width in one language and broken in the other.** Size every column for the longer of the two languages, not the one being looked at.

## Page layout and scrolling

**A panel meant to fill the screen grows past the bottom instead.** Telling a box to fill the leftover space only works when there is a fixed height to leave space in. With only a minimum height set, there is no leftover space to share — the card keeps growing, the pager slides off the bottom, and the page grows a scrollbar it should not have.

**The last few rows are cut off with no way to reach them.** Making a ready-made component fill a box requires every layer inside it to cooperate. One layer that was never styled quietly goes back to sizing itself to its content, overflows, and gets clipped. Nothing errors — the rows are simply unreachable. Check the layers actually on screen, not the ones you expect to be there.

**The whole page scrolls when only the list should.** Header, filters and pager should stay put while the content area scrolls on its own.

**The page jumps sideways when a dialog opens.** Locking the page behind a dialog removes the scrollbar, and everything shifts by its width. Replace the width you took away.

## Modals, drawers and confirmations

**The confirmation box comes out in the wrong font and the wrong language.** The quick built-in confirmation is drawn outside the app, so it never sees the app's theme, font or language settings. Use the version that lives inside the app.

**A confirmation appears at the top of the screen, nowhere near what you clicked.** On a tall screen it lands far from the row that triggered it. Centre it.

**A confirmation holding two sentences comes out taller than it is wide.** The default width is too narrow, so every line breaks after eight or nine words. Widen it to match the rest of the app's dialogs.

**A delete confirmation looks exactly like a harmless one.** Mark destructive confirmations in red, and do it where the dialog is written, so anyone reading that code can see it deletes something without opening another file.

**Double-clicking submit sends the form twice.** Disable the button and show it working while the request is in flight.

## Tabs and horizontal strips

**Choosing the last tab hides every other tab.** A scrolling tab strip only shows a few at a time. Tap the one at the right edge and it becomes the only one on screen, with nothing to say four more sit behind it. When a tab is chosen, slide it into the middle so its neighbours stay visible on both sides.

**Choosing a tab scrolls the whole panel with it.** Bringing a tab into view drags the page or the drawer along too. Only the strip should move.

**Tabs wrap onto three lines on a phone and eat the list below.** Tabs are a filter, not the content. Scroll them sideways instead of letting them wrap.

**A card anchored to the header stays put while the list scrolls underneath it.** It ends up hovering over content it has nothing to do with. Close it on the first scroll.

## Loading, empty and error states

**A spinner in the middle of a box tells you nothing about what is coming.** Use placeholders shaped like the real layout, so the screen settles into itself instead of swapping one thing for another.

**Toast messages come out in the wrong theme and language.** Same cause as the confirmation box — they are drawn outside the app and never see its settings.

**Logging back in dumps you on the dashboard instead of where you were.** A session expiring mid-action should remember the page the user was aiming for and return them to it.

**A missing saved setting puts the app into a half-signed-in state.** Reading a stored value that is not there, and defaulting badly, leaves the app believing someone is signed in with no account behind it. Treat a missing value as missing.

## Images and files

**A broken image link leaves a broken-image icon sitting in the layout.** Every remote image needs something to fall back to.

**A missing profile picture shows a broken icon instead of initials.** Avatars should fall back to initials, never to the browser's own placeholder.

**Checking a file in the browser is not the same as checking it on the server.** The browser check is a courtesy so the user finds out quickly. It is not a safeguard. Both are needed.

**Images far down the page slow down the first paint.** Load anything below the fold only when it is needed.

## Responsive behaviour

**A phone bug gets fixed and verified on a desktop.** A report arrives with a phone screenshot, and the fix is checked at desktop width — where nothing would have overflowed either way. The bug survives both the fix and the check. Verify at the width that showed the problem.

**The wrong thing gets widened because the real cause was never found.** Two different things can be setting an element's size. Changing the one that is easier to reach does nothing, and the result reads as "the fix didn't apply" rather than "I changed the wrong thing". Find where the size actually comes from first.

**A screen is called finished without being seen at every size.** Check phone, tablet, small laptop, desktop and wide desktop before calling anything done. No sideways scrolling on the page itself at any of them.

## Language, dates and numbers

**Switching language leaves half the messages in English.** A message built once when the app starts is frozen in whatever language was active at that moment. Build messages at the point they are shown, not when the app loads.

**The component library's own buttons stay in English.** The library has its own language setting, separate from the app's. Set both.

**A message that fits in English overflows its field in the other language.** Run the error cases again in the second language, not just the happy path.

**Numbers jump around as they update.** Where figures line up in a column, use even-width digits so nothing shifts as values change.

## Sessions and sign-in

**A failed submit or purchase leaves the button spinning forever.** The loading state is switched off only on the path where the request succeeds, so a request that fails leaves the button spinning with no error message and no way to try again. Turn the loading state off on every outcome, success or failure, before deciding what to show next.

**A success message appears for something that has only just started.** The message fires the moment the action is sent, not the moment it is confirmed, so the person is told something has finished while it is still in progress — a payment, a transfer, a submission. Show the outcome only once it has actually been confirmed, and use a clearly different in-progress message until then.

**An expired or already-used one-time code is reported as the session timing out.** The code and the session are two separate things, but a failed one-time code is caught by the same handler as an expired session and shown the same message. The person has been signed in the whole time; only the code has failed. Give a one-time code its own error message, separate from the one used for an expired session.

**Verify sends a code the person has partly deleted.** After a Backspace in the one-time-code boxes, the screen still holds the full code from before, so Verify stays enabled and sends the old code. The code boxes only report a change once every box is filled; the screen has to listen to every keystroke instead.

**A one-time-code screen looks exactly the same after the code has expired.** A countdown runs in the background but is never shown, so pressing Verify after the code has expired only produces a general error. Show the time left, and say when it has run out.

**Clearing the browser removes the "too many codes, wait an hour" block.** The resend limit is remembered only by the browser. The server has to enforce it; the screen only displays it.

**People are signed out whenever the network drops for a moment.** Any failed attempt to renew the session, including being offline, is treated as an expired session.

**Signing out sometimes never finishes.** The sign-out waits for a slow network call that has no time limit, so the person is stuck on a spinner.

## Rendering and performance

**After a build-tool upgrade, every page that contains one particular field is a blank white page, while every automated test passes.** A library written in an older module format is loaded one way by the new build tool and another way by the test runner. After any upgrade, open the production build in a real browser and visit the affected pages.

**Right after a deploy, some people get a blank white page until they clear their cache.** A request for a file that only the previous version had received the app's main page instead of "not found", and a cache kept that wrong answer.

**The same picture appears twice on a screen, and only one copy is the right size.** One instance was given a small, resized version to match where it sits; the other was left pointing at the original file, so it downloads something many times larger than the space it is shown in. Check every place an image appears on its own, not just the first place it was built.

**A setting meant to clear a dialog between openings quietly stops working after an update.** The option that resets its fields on close was renamed in the library it comes from, and the old name is still accepted with no error or warning — it simply does nothing. The dialog opens a second time still holding what was typed into it the first time. Check the option's exact current name after any update, not just that one is still set somewhere.

## Browser and platform quirks

**A page works everywhere except in one browser, with an error that looks like a missing file.** Two folders or files exist with names that differ only by capital letters, which most systems treat as the same name and one browser does not. The import written in the code is correct; the casing on disk is not. Rename the file or folder so every reference to it matches exactly.

**Dragging inside a card selects something else on the page instead of the card's own text.** The whole card is wrapped in a link, and a separate link or button also sits inside it. After a hard reload, the browser's own parser can split that into two elements instead of one properly nested inside the other, and the drag then starts on whichever element the parser put on top. Do not nest a link or button inside another link — wrap the card in a plain element instead and handle the click in code.

**A validation check that used to run when a field lost focus stops running after a browser update.** The browser changed which low-level event a text field fires when focus leaves it, and the check was written to listen for the older one. Nothing errors; the check simply never fires again. Listen for the event the field actually fires today, and re-check this after browser updates rather than assuming it still holds.

---

- [ ] A tooltip is attached only where text is genuinely cut off, and only once the product's own truncation policy allows clipping at all
- [ ] Cut-off measurements are re-taken after the table redraws and after fonts finish loading, not just once on first render
- [ ] Every open dropdown, date picker and tooltip closes or repositions correctly when the page scrolls, and none of them escape a dialog they were opened inside
- [ ] Every filter, search box and date field has a clear icon, filters live in the address bar, and changing a filter never gets silently undone by a page change
- [ ] "No results" and "nothing here yet" are shown as two different screens, each with its own way forward
- [ ] Tables show a scroll indicator when there are more columns than fit, are not drawn at all with zero rows, and don't strand anyone on an emptied last page
- [ ] Only the intended area of the page scrolls, and opening a dialog does not shift the page sideways
- [ ] Confirmations are centred, sized to their content, styled like the rest of the app, and destructive ones are visibly marked
- [ ] Submit buttons are disabled while a request is in flight, and a failed request always turns the loading state back off
- [ ] A success message is shown only once an action is actually confirmed, never the moment it is merely sent
- [ ] A one-time code failing is never shown to the person as their session expiring
- [ ] Tabs stay reachable when chosen, and only the tab strip scrolls, not the whole panel
- [ ] Loading, empty and error states are visibly different from one another and match the app's own theme and language
- [ ] Images and avatars fall back cleanly when missing, and every file check done in the browser is repeated on the server
- [ ] Every duplicated image or setting on a screen has been checked in each place it appears, not assumed to match
- [ ] Every fix is verified at the screen size that showed the bug, then checked again at every other size before it is called done
- [ ] Every language in use is checked for missing translations, overflowing text and the separate language setting on any ready-made control library in use
- [ ] File and folder names are checked for casing, and no link or button is ever nested inside another link
