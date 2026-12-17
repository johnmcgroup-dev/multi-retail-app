# Upgrading to this release (money stored in whole minor units)

This release changes how every amount of money is stored: prices, balances, payments and costs become whole numbers of the smallest unit (cents, kobo), exactly as described in `docs/DECISIONS.md`. Your existing data is converted automatically the first time the app starts. It is one all-or-nothing step: if anything fails, nothing is changed.

## Before you install (do not skip)

1. **Back up your data.** Open the app the way you normally do, log in as the Super Admin, go to **Backup & Restore**, and download a backup. Copy the file somewhere safe, off this computer.
2. **Back up the code.** Push to GitHub (`git add .`, `git commit -m "Backup before money conversion"`, `git push`) and/or copy the project folder.

## Installing

1. Unzip the new release over your project folder, replacing files.
2. In the VS Code terminal run `npm run dev`. Missing packages install themselves.
3. Open the app in the **same browser and at the same address** as before.
4. Log in. The conversion has already happened.

## What to check straight away

- A few product prices, the same as before (for example a price of 1250.50 still shows as 1250.50).
- A customer balance and a supplier balance.
- Company Settings: the currency is the one you expect.
- Try one small sale and one expense.

## If anything looks wrong

Do not keep working. Restore the backup you made before installing: **Backup & Restore**, then choose the file. It restores your old data and the app converts it again.

## Things that behave differently

- Amounts are typed in the usual way (1250.50). More decimal places than the currency has (for example 10.005 in dollars) are refused with a message, never rounded.
- A business cannot change to a currency with a different number of decimal places (for example dollars to yen) once it has recorded anything, because that would change what every stored amount means. Changing between currencies with the same number of decimals is allowed; amounts are relabelled, not converted.
- Backups made from now on are a newer format: an older version of the app will refuse them rather than misread the amounts. This version still restores older backups.
