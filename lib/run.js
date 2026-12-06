// Shared wrapper for the scripts: runs main, prints a clear error with the transaction id, closes clients.
export async function run(main, ...clients) {
  try {
    await main();
  } catch (err) {
    console.error("❌ Error:", err.message);
    if (err.transactionId) console.error("Transaction ID:", err.transactionId.toString());
    process.exitCode = 1;
  } finally {
    for (const c of clients) c?.close?.();
  }
}
