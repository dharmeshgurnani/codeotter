# README GIF: CodeOtter reviewing a one-line diff that removes a prototype-pollution guard.
# Record with:  GROQ_API_KEY=... vhs bench/gif/review.tape   (after bash bench/gif/make-demo.sh ~/otter-demo)
Output assets/videos/review-demo.gif

Set Shell "powershell"
Set FontSize 18
Set Width 1280
Set Height 820
Set Padding 24
Set Theme "Dracula"
Set TypingSpeed 45ms
Set WindowBar Colorful

Hide
Type "cd $HOME/otter-demo; Remove-Item Env:NO_COLOR -ErrorAction SilentlyContinue; function prompt { '$ ' }; Clear-Host"
Enter
Sleep 1s
Show

Type "git diff"
Enter
Sleep 3s
Type "npx -y codeotter review --provider groq --model openai/gpt-oss-20b"
Sleep 500ms
Enter
Wait+Screen@120s /Review Findings/
Sleep 7s
