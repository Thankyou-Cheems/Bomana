package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func readyTerrainStore(t testing.TB, count int) *localDataStore {
	t.Helper()
	store := &localDataStore{
		root: t.TempDir(), files: make(map[string]*cacheFileProgress),
		selectedMaps: make(map[string]struct{}), syncRequests: make(chan struct{}, 1),
	}
	index := make(map[string][]string)
	for i := count - 1; i >= 0; i-- {
		id := fmt.Sprintf("map_%03d", i)
		store.selectedMaps[id] = struct{}{}
		paths := []string{id + ".bth"}
		if i < 48 {
			paths = append(paths, id+".detail.bth")
		}
		for _, path := range paths {
			store.files[path] = &cacheFileProgress{file: terrainManifestFile{Path: path, SizeBytes: 10}, state: "cached", cachedBytes: 10}
		}
		index[id] = paths
	}
	store.applyTerrainIndex(index)
	return store
}

func TestTerrainStatusTracksProgressAndRestoredIndex(t *testing.T) {
	store := readyTerrainStore(t, 3)
	snapshot := store.catalogSnapshot()
	original := store.Status()
	if len(original.Maps) != 3 || original.Maps[0].ID != "map_000" || original.Maps[2].ID != "map_002" {
		t.Fatal(original)
	}
	detail := store.files["map_000.detail.bth"]
	detail.cachedBytes, detail.state = 4, "downloading"
	changed := store.Status()
	if changed.Maps[0].CachedBytes != 14 || changed.Maps[0].State != "downloading" || original.Maps[0].CachedBytes != 20 {
		t.Fatal(changed)
	}
	store.beginManifest(terrainManifest{MapCount: 1}, nil)
	if len(store.Status().Maps) != 0 {
		t.Fatal("previous maps survived a new manifest")
	}
	store.applyTerrainIndex(map[string][]string{"other": {"other.bth"}})
	if status := store.Status(); len(status.Maps) != 1 || status.Maps[0].ID != "other" {
		t.Fatal(status)
	}
	store.restoreCatalogAfterFailure(snapshot, errors.New("offline"))
	if !slices.Equal(changed.Maps, store.Status().Maps) {
		t.Fatal("failed to restore map rows")
	}
}

func TestTerrainRequestCachedMapSkipsDuplicateWriteButRetriesIncompleteDetail(t *testing.T) {
	store := readyTerrainStore(t, 2)
	if err := store.SetSelectedMaps([]string{"map_000", "map_001"}); err != nil {
		t.Fatal(err)
	}
	<-store.syncRequests
	file := filepath.Join(store.root, terrainSelectionFileName)
	stamp := time.Unix(1000000000, 0)
	if err := os.Chtimes(file, stamp, stamp); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if err = store.RequestMap("map_001"); err != nil {
		t.Fatal(err)
	}
	after, err := os.Stat(file)
	if err != nil || !after.ModTime().Equal(before.ModTime()) || len(store.syncRequests) != 0 {
		t.Fatal("cached request replaced the selection or scheduled a download")
	}
	detail := store.files["map_001.detail.bth"]
	detail.cachedBytes, detail.state = 0, "error"
	if err = store.RequestMap("map_001"); err != nil {
		t.Fatal(err)
	}
	if len(store.syncRequests) != 1 || store.priorityMap != "map_001" {
		t.Fatal("incomplete detail needs priority and a retry")
	}
	if err = store.RequestMap("unknown"); err == nil {
		t.Fatal("unknown map accepted")
	}
}

func BenchmarkTerrainStatus(b *testing.B) {
	store := readyTerrainStore(b, 162)
	b.ReportAllocs()
	for b.Loop() {
		if store.Status().CachedMapCount != 162 {
			b.Fatal("missing maps")
		}
	}
}
