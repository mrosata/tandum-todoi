package com.rosatapanchanan.tandem

import android.content.Context
import androidx.glance.appwidget.updateAll
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Runs a sync whenever there's a connection, and keeps trying if it drops. */
class SyncWorker(c: Context, p: WorkerParameters) : CoroutineWorker(c, p) {
    override suspend fun doWork(): Result = try {
        Api.sync(applicationContext)
        Result.success()
    } catch (e: IOException) {
        Result.retry()
    } catch (e: SignedOut) {
        Result.success()
    } catch (e: Refused) {
        Store.update(applicationContext) { it.copy(problem = "Couldn't refresh") }
        Result.success()
    } finally {
        TandemWidget().updateAll(applicationContext)
    }

    companion object {
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun now(c: Context) {
            val work = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(online)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
                .build()
            // Replacing is safe: unsent changes stay saved until the server has them.
            WorkManager.getInstance(c).enqueueUniqueWork("sync", ExistingWorkPolicy.REPLACE, work)
        }

        fun regularly(c: Context) {
            val work = PeriodicWorkRequestBuilder<SyncWorker>(30, TimeUnit.MINUTES).setConstraints(online).build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork("regular", ExistingPeriodicWorkPolicy.KEEP, work)
        }

        fun stop(c: Context) = WorkManager.getInstance(c).run { cancelUniqueWork("sync"); cancelUniqueWork("regular") }
    }
}
