// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"cmp"
	"container/heap"
	"slices"
	"testing"
	"time"

	"github.com/autobrr/qui/internal/models"
)

func FuzzSchedulerGetStatusListsTasksInDequeueOrder(f *testing.F) {
	f.Add([]byte{2, 1, 2, 2, 2, 4, 1, 3, 6, 0, 4, 8, 1, 1, 10, 2, 1, 12})
	f.Add([]byte{0, 0, 8, 0, 0, 6})
	f.Add([]byte{0, 3, 41, 0, 1, 45, 0, 1, 43})
	f.Add([]byte{4, 0, 6, 8, 0, 4, 12, 0, 2})
	f.Add([]byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15})
	f.Add([]byte{})
	f.Fuzz(func(t *testing.T, raw []byte) {
		base := time.Date(2026, time.July, 1, 12, 0, 0, 0, time.UTC)
		s := &searchScheduler{
			inFlight:   make(map[int]*taskItem),
			jobs:       make(map[uint64]*jobState),
			workerPool: make(chan struct{}, 4),
		}
		var queued, inFlight []*taskItem
		seen := make(map[uint64]bool)
		for i := 0; i+3 <= len(raw); i += 3 {
			taskID := uint64(raw[i+2] >> 1)
			if seen[taskID] {
				continue
			}
			seen[taskID] = true
			jobID := uint64(raw[i] >> 2)
			item := &taskItem{
				task: workerTask{
					jobID:   jobID,
					taskID:  taskID,
					indexer: &models.TorznabIndexer{ID: i + 1, Name: "Indexer"},
				},
				priority: int(raw[i] % 3),
				created:  base.Add(time.Duration(raw[i+1]%4) * time.Second),
			}
			s.jobs[jobID] = &jobState{totalTasks: 1}
			if raw[i+2]&1 == 1 {
				s.inFlight[item.task.indexer.ID] = item
				inFlight = append(inFlight, item)
				continue
			}
			heap.Push(&s.taskQueue, item)
			queued = append(queued, item)
		}

		slices.SortFunc(queued, func(a, b *taskItem) int {
			return cmp.Or(cmp.Compare(a.priority, b.priority), a.created.Compare(b.created), cmp.Compare(a.task.taskID, b.task.taskID))
		})
		slices.SortFunc(inFlight, func(a, b *taskItem) int {
			return cmp.Or(a.created.Compare(b.created), cmp.Compare(a.task.taskID, b.task.taskID))
		})
		wantQueued := taskIDsOfItems(queued)
		wantInFlight := taskIDsOfItems(inFlight)

		first := s.GetStatus()
		for range 3 {
			status := s.GetStatus()
			if got := taskIDsOfStatuses(status.QueuedTasks); !slices.Equal(got, wantQueued) {
				t.Fatalf("queued order = %v, want %v by priority, age, then task ID", got, wantQueued)
			}
			if got := taskIDsOfStatuses(status.InFlightTasks); !slices.Equal(got, wantInFlight) {
				t.Fatalf("in-flight order = %v, want %v by age, then task ID", got, wantInFlight)
			}
			jobIDs := make([]uint64, 0, len(status.ActiveJobs))
			for _, job := range status.ActiveJobs {
				jobIDs = append(jobIDs, job.JobID)
			}
			if !slices.IsSorted(jobIDs) || len(jobIDs) != len(s.jobs) {
				t.Fatalf("active jobs = %v, want all %d jobs by job ID", jobIDs, len(s.jobs))
			}
			if !slices.Equal(status.QueuedTasks, first.QueuedTasks) || !slices.Equal(status.InFlightTasks, first.InFlightTasks) || !slices.Equal(status.ActiveJobs, first.ActiveJobs) {
				t.Fatalf("two calls on the same state differ: %+v and %+v", first, status)
			}
		}

		dequeued := make([]uint64, 0, len(wantQueued))
		for s.taskQueue.Len() > 0 {
			dequeued = append(dequeued, heap.Pop(&s.taskQueue).(*taskItem).task.taskID)
		}
		if !slices.Equal(dequeued, wantQueued) {
			t.Fatalf("dequeue order = %v, status listed %v", dequeued, wantQueued)
		}
	})
}

func taskIDsOfItems(items []*taskItem) []uint64 {
	ids := make([]uint64, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.task.taskID)
	}
	return ids
}

func taskIDsOfStatuses(tasks []SchedulerTaskStatus) []uint64 {
	ids := make([]uint64, 0, len(tasks))
	for _, task := range tasks {
		ids = append(ids, task.TaskID)
	}
	return ids
}
