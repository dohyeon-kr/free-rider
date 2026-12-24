cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.45.1"
  sha256 arm:   "d3fb4d90b77c7cacb9d1a92ed849f20f475c79fe8f00a46cf5eff8c3d46914e9",
         intel: "9f5a9d242ba43490e6d9bebccdf95aabf9606095cc18a8d294702a42c01ddb26"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
