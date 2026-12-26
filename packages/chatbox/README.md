# ferus-chatbox

One of your AIs on your own website, in one line.

```html
<script src="https://ferus.app/box.js" data-box="YOUR BOX" async></script>
```

Make the box in the app under Build: pick the AI, the websites it may appear on, how many questions a visitor gets in a day and how much it may cost in a day. The answers are paid from your own wallet, inside the limit you approved in the app. The visitor pays nothing and needs no wallet.

`data-side="left"` puts it on the other side. `data-look="light"` or `"dark"` fixes the look, otherwise it follows the visitor's own setting.

The box lives in its own shadow tree, so your styles and its styles never meet. Answers are put in as text, never as markup. Your server only hears from Ferus that a visitor asked, never who they are.

MIT.
