import repository from './repository'

export default {
  getAuthoritySnapshot(studyUid, studyVersion, signal) {
    return repository.get(
      `integrations/study-authority/studies/${studyUid}/snapshot`,
      {
        params: { specificStudyVersion: studyVersion ?? 0 },
        ignoreErrors: true,
        signal,
      }
    )
  },
  getWorkingResource(studyUid, resource, studyVersion, signal) {
    return repository.get(`studies/${studyUid}/${resource.path}`, {
      params: {
        specificStudyVersion: studyVersion ?? 0,
        ...(resource.list ? {} : { page_size: 1, total_count: true }),
      },
      ignoreErrors: true,
      signal,
    })
  },
}
